import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { call } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { objective } from '../src/objectives.ts';
import { accessReport } from '../tools/audit.ts';
import { client } from '../tools/client.ts';
import { fixture } from './stack.ts';

test('scoped identities are revocable across restarts with minimized access records', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const token = randomBytes(32).toString('hex');
  const scoped = { ...c, tokens: { client: token } };
  const g = {
    principal: 'till-17',
    scope: 'store-A17',
    expires: Date.now() + 60000,
    digest: fingerprint(token),
  };
  assert.equal((await call(c, 'gateway', 'client', '/v1/clients', g)).status, 403);
  assert.equal(
    (await call(c, 'gateway', 'registrar', '/v1/clients', { ...g, expires: 1 })).status,
    422,
  );
  assert.equal((await call(c, 'gateway', 'registrar', '/v1/clients', g)).status, 200);
  assert.equal((await call(c, 'gateway', 'registrar', '/v1/clients', g)).status, 409);
  const a = client(scoped, 'store-A17', 'private-reference', 1);
  assert.equal((await a.core()).status, 200);
  assert.equal((await client(scoped, 'store-B03', 'elsewhere', 1).core()).status, 403);
  assert.equal((await call(scoped, 'gateway', 'client', '/v1/holds', {})).status, 403);
  const revoke = () => call(c, 'gateway', 'registrar', '/v1/clients/till-17/revoke', {});
  assert.equal((await revoke()).status, 200);
  assert.equal((await revoke()).status, 200);
  await lab.stop('gateway');
  await lab.start('gateway');
  assert.equal((await a.sensitive()).status, 403);
  const info = await call(c, 'gateway', 'registrar', '/v1/clients/till-17');
  assert.equal(info.status, 200);
  assert.ok(!JSON.stringify(info).includes(g.digest));
  await lab.shutdown();
  const report = accessReport(c.dir);
  const rows = report.find((r) => r.service === 'gateway')?.totals;
  assert.ok(rows?.some((r) => r.actor === 'client/till-17' && r.status === 403 && r.requests === 2));
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'));
  try {
    const audit = JSON.stringify(db.prepare('SELECT * FROM access_log').all());
    for (const secret of [g.digest, token, 'private-reference']) assert.ok(!audit.includes(secret));
    assert.throws(() => db.exec('UPDATE access_log SET status=200'), /append-only/);
  } finally {
    db.close();
  }
});

test('dependency inventory distinguishes a stopped witness from a gateway outage', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  assert.equal((await call(c, 'control', 'client', '/v1/assets')).status, 403);
  const assets = async () =>
    (await call(c, 'control', 'observer', '/v1/assets')).data as {
      entries: { gatewayReadable: boolean; objective: unknown }[];
      witnessLive: boolean;
      restrictions: unknown;
    };
  assert.equal((await assets()).witnessLive, true);
  await lab.stop('ledger');
  const state = await assets();
  assert.equal(state.witnessLive, false);
  assert.deepEqual(state.restrictions, { held: 0, manual: 0, temporary: 0 });
  assert.equal(state.entries.length, 10);
  assert.ok(state.entries.every((row) => row.gatewayReadable));
  assert.equal((await client(c, 'store-A17', 'alive', 1).core()).status, 200);
  await lab.stop('gateway');
  const offline = await assets();
  assert.ok(offline.entries.every((row) => !row.gatewayReadable));
  assert.equal(offline.restrictions, null);
  assert.deepEqual(offline.entries[0].objective, objective('store-A17'));
});
