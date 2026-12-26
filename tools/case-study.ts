import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cluster, localConfig } from '../src/cluster.ts';
import { call } from '../src/http.ts';
import { approveBoth, client } from './client.ts';

const dir = mkdtempSync(join(tmpdir(), 'case-study-'));
const c = localConfig(dir, true);
const lab = cluster(c);
const sale = client(c, 'store-A17', 'R-1086', 8640);
const peer = client(c, 'store-B03', 'R-1076', 5400);
const statement = client(c, 'desk-F06', 'B-902', 0);
try {
  await lab.startAll();
  assert.equal((await sale.core()).status, 200);
  assert.equal((await sale.record(6840)).status, 200);
  const envelope = {
    timestamp: new Date().toISOString(),
    id: '1798275600.42',
    agent: { id: '001' },
    rule: { id: '120101', level: 13 },
    data: { boundary: { ref: 'R-1086' } },
  };
  const entry = await call(c, 'control', 'wazuh', '/v1/integrations/wazuh', envelope);
  assert.equal(entry.status, 202);
  const conflict = await sale.find((i) => i.state === 'conflict');
  assert.equal(conflict.reason, 'evidence_mismatch');
  assert.equal(conflict.actual, 6840);
  assert.equal((await sale.sensitive()).status, 423);
  assert.equal((await sale.core('order-2', 'other')).status, 200);
  assert.equal((await peer.core()).status, 200);
  assert.equal((await peer.sensitive()).status, 200);
  console.log(
    '1. Alert accepted; A17 export locked (423), A17 checkout and B03 export committed (200).',
  );
  const ticket = 'ADJ-1086';
  const adj = await call(c, 'ledger', 'accounting', '/v1/adjustments', {
    ticket,
    incidentId: conflict.id,
    scope: conflict.scope,
    ref: conflict.ref,
    originalUnits: 6840,
    delta: 1800,
  });
  assert.equal(adj.status, 200);
  const recheck = await call(c, 'control', 'security', `/v1/incidents/${conflict.id}/rechecks`, {
    version: conflict.version,
    ticket,
  });
  assert.equal(recheck.status, 200);
  const ready = await sale.find((i) => i.state === 'review');
  assert.equal(ready.actual, 8640);
  assert.deepEqual(ready.approvals, []);
  assert.equal((await sale.sensitive()).status, 423);
  console.log(
    '2. A separate +1800 record reconciled 6840 to 8640 cents. No release before a fresh review.',
  );
  await approveBoth(c, ready);
  const done = await sale.find((i) => i.state === 'closed');
  assert.equal((await sale.sensitive()).status, 200);
  const original = await call(c, 'ledger', 'receipt_reader', '/v1/records/store-A17/R-1086');
  assert.deepEqual(original.data, { scope: 'store-A17', ref: 'R-1086', units: 6840 });
  console.log(
    '3. Original receipt preserved. Two approvals, isolated trial and gateway readback completed.',
  );
  await statement.record(1);
  await statement.burst();
  const privacy = await statement.find((i) => i.state === 'conflict');
  assert.equal(
    (
      await call(c, 'control', 'security', `/v1/incidents/${privacy.id}/rechecks`, {
        version: privacy.version,
        ticket,
      })
    ).status,
    409,
  );
  assert.equal((await statement.sensitive()).status, 423);
  console.log(
    '4. One external copy versus zero expected. A financial ticket cannot reopen the disclosure case.',
  );
  const audit = await call(c, 'control', 'observer', `/v1/incidents/${done.id}`);
  const history = (audit.data as { history: { event: string }[] }).history;
  console.log('Retail trace:', history.map((row) => row.event).join(' → '));
} finally {
  await lab.shutdown();
  rmSync(dir, { recursive: true, force: true });
}
