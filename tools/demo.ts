import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cluster, localConfig } from '../src/cluster.ts';
import { call } from '../src/http.ts';
import { approveBoth, client } from './client.ts';

const dir = mkdtempSync(join(tmpdir(), 'boundary-demo-'));
const config = localConfig(dir, true);
const lab = cluster(config);
const target = client(config, 'store-A17', 'R-1086', 8640);
const peer = client(config, 'store-B03', 'R-1092', 9820);
const checks: string[] = [];
function ok(label: string) {
  checks.push(label);
  console.log('  PASS', label);
}
try {
  await lab.startAll();
  console.log('Containment Is All You Need | 4 local processes | temporary databases');
  await target.burst();
  const incident = await target.find((x) => x.state === 'waiting');
  assert.equal((await target.sensitive()).status, 423);
  ok('Three committed jobs triggered a scoped hold. Next export returned HTTP 423.');
  await lab.stop('control');
  assert.equal((await target.sensitive()).status, 423);
  assert.equal((await target.core('next-order', 'R-1087')).status, 200);
  assert.equal((await peer.core()).status, 200);
  assert.equal((await peer.sensitive()).status, 200);
  ok('Controller killed. Checkout still commits, local restriction holds, peer export succeeds.');
  await lab.stop('gateway');
  await lab.start('gateway');
  assert.equal((await target.sensitive()).status, 423);
  assert.equal((await target.core('next-order', 'R-1087')).status, 200);
  ok('Gateway restarted. Hold and idempotent order survive a new process.');
  assert.equal((await target.record()).status, 200);
  await lab.start('control');
  const x = await target.find((i) => i.state === 'review');
  assert.equal(x.id, incident.id);
  await approveBoth(config, x);
  const result = await target.find((i) => i.state === 'closed');
  assert.equal((await target.sensitive()).status, 200);
  ok('Independent receipt, two local role tokens, rollback-only trial and confirmed release.');
  const mismatch = client(config, 'desk-F06', 'B-902', 0);
  await mismatch.record(1);
  await mismatch.burst();
  await mismatch.find((i) => i.state === 'conflict');
  assert.equal((await mismatch.sensitive()).status, 423);
  ok('Bank profile: 1 external copy vs 0 expected. Hold remains active.');
  const trace = await call(config, 'control', 'observer', `/v1/incidents/${result.id}`);
  assert.equal(trace.status, 200);
  console.log(
    '  Trace:',
    (trace.data as { history: { event: string }[] }).history.map((row) => row.event).join(' → '),
  );
  console.log(`${checks.length} checks passed. No production integrations.`);
} finally {
  await lab.shutdown();
  rmSync(dir, { recursive: true, force: true });
}
