import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import type { Incident } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { approveBoth, client, vote } from '../tools/client.ts';
import { detail, fixture } from './stack.ts';

const { lab, c, dispose } = fixture();

before(async () => {
  const db = new DatabaseSync(join(c.dir, 'ledger.sqlite'));
  db.exec(
    "CREATE TABLE statements(scope TEXT NOT NULL,ref TEXT NOT NULL,units INTEGER NOT NULL,PRIMARY KEY(scope,ref)) STRICT; INSERT INTO statements VALUES('store-A17','legacy',16); PRAGMA user_version=1",
  );
  db.close();
  await lab.startAll();
});
after(dispose);
const post = (a: unknown) => call(c, 'ledger', 'accounting', '/v1/adjustments', a);
const adjust = (x: Incident, ticket: string, delta: number) => ({
  ticket,
  incidentId: x.id,
  scope: x.scope,
  ref: x.ref,
  originalUnits: x.actual,
  delta,
});
function recheck(x: Incident, ticket?: string) {
  return call(c, 'control', 'security', `/v1/incidents/${x.id}/rechecks`, {
    version: x.version,
    ticket,
  });
}
test('v1 statement survives migration and ledger restart unchanged', async () => {
  for (let i = 0; i < 2; i++) {
    const result = await call(c, 'ledger', 'receipt_reader', '/v1/records/store-A17/legacy');
    assert.deepEqual(result.data, { scope: 'store-A17', ref: 'legacy', units: 16 });
    if (!i) {
      await lab.stop('ledger');
      await lab.start('ledger');
    }
  }
});
test('adjustment is separate, bound to one case, immutable and insufficient to release', async () => {
  const t = client(c, 'store-A17', 'sale', 8640);
  await t.record(6840);
  await t.burst();
  const x = await t.find((i) => i.state === 'conflict');
  const a = adjust(x, 'ADJ-1001', 1800);
  const path = `/v1/incidents/${x.id}/rechecks`;
  assert.equal((await recheck(x)).status, 409);
  assert.equal((await recheck(x, a.ticket)).status, 422);
  assert.equal((await post({ ...a, originalUnits: 1 })).status, 409);
  assert.equal((await post(adjust(x, 'ADJ-1002', 10))).status, 200);
  assert.equal((await recheck(x, 'ADJ-1002')).status, 422);
  assert.equal(
    (await post({ ...a, ticket: 'ADJ-1003', incidentId: '14c27953-718c-4741-8146-487acea82b9e' }))
      .status,
    200,
  );
  assert.equal((await recheck(x, 'ADJ-1003')).status, 422);
  assert.equal((await call(c, 'ledger', 'security', '/v1/adjustments', a)).status, 403);
  assert.deepEqual((await post(a)).data, { replayed: false });
  assert.deepEqual((await post(a)).data, { replayed: true });
  assert.equal((await post({ ...a, delta: 1 })).status, 409);
  assert.equal(
    (await call(c, 'control', 'owner', path, { version: x.version, ticket: a.ticket })).status,
    403,
  );
  assert.equal((await t.sensitive()).status, 423);
  assert.equal((await detail(c, x.id)).x.state, 'conflict');
  const race = await Promise.all([recheck(x, a.ticket), recheck(x, a.ticket)]);
  assert.deepEqual(race.map((a) => a.status).sort(), [200, 409]);
  const ready = await t.find((i) => i.state === 'review');
  assert.equal(ready.actual, 8640);
  assert.deepEqual(ready.adjustment, a);
  assert.deepEqual(ready.approvals, []);
  assert.equal((await vote(c, x, 'security')).status, 409);
  assert.equal((await t.sensitive()).status, 423);
  await lab.stop('control');
  await lab.start('control');
  await lab.stop('ledger');
  await approveBoth(c, ready);
  const paused = await t.find((i) => i.state === 'approved' && i.attempts > 0);
  assert.equal(paused.reason, 'peer_or_policy_unavailable');
  assert.equal((await t.sensitive()).status, 423);
  await lab.start('ledger');
  await t.find((i) => i.state === 'closed');
  assert.equal((await t.sensitive()).status, 200);
  const original = await call(c, 'ledger', 'receipt_reader', '/v1/records/store-A17/sale');
  assert.deepEqual(original.data, { scope: 'store-A17', ref: 'sale', units: 6840 });
  const events = (await detail(c, x.id)).history;
  assert.ok(events.some((e) => e.event === 'evidence_mismatch' && e.snapshot.actual === 6840));
  assert.equal(events.filter((e) => e.event === 'adjustment_submitted').length, 1);
  assert.equal(events.filter((e) => e.event === 'approval_recorded').length, 2);
});
test('disclosure or visibility conflicts cannot be offset as if they were money', async () => {
  for (const scope of ['desk-F06', 'account-U08'] as const) {
    const t = client(c, scope, 'privacy', 1);
    await t.record(2);
    await t.burst();
    const x = await t.find((i) => i.state === 'conflict');
    assert.equal((await post(adjust(x, 'ADJ-2001', -1))).status, 400);
    assert.equal((await recheck(x, 'ADJ-1001')).status, 409);
    assert.equal((await recheck(x)).status, 409);
    assert.equal((await t.sensitive()).status, 423);
  }
});

test('a conflicting ticket on a restored ledger stops release even after both votes', async () => {
  const t = client(c, 'merchant-M21', 'restore', 9800);
  await t.record(9600);
  await t.burst();
  const conflict = await t.find((x) => x.state === 'conflict');
  const ticket = adjust(conflict, 'ADJ-3300', 200);
  assert.equal((await post(ticket)).status, 200);
  assert.equal((await recheck(conflict, ticket.ticket)).status, 200);
  const ready = await t.find((x) => x.state === 'review');

  // Swap in another ledger directory on the same local port without editing the original.
  const restored = fixture();
  await lab.stop('ledger');
  try {
    await lab.start('ledger', { ...c, dir: restored.c.dir, witnessKey: restored.c.witnessKey });
    assert.equal((await t.record(9600)).status, 200);
    assert.equal((await post({ ...ticket, delta: 150 })).status, 200);
    await approveBoth(c, ready);
    const stopped = await t.find((x) => x.state === 'conflict');
    assert.equal(stopped.reason, 'adjustment_changed');
    assert.deepEqual(stopped.approvals, []);
    assert.equal((await recheck(stopped, ticket.ticket)).status, 409);
    assert.equal((await t.sensitive()).status, 423);
    const events = (await detail(c, stopped.id)).history;
    assert.equal(events.filter((e) => e.event === 'approval_recorded').length, 2);
    assert.ok(!events.some((e) => e.event === 'release_committed'));
  } finally {
    await lab.stop('ledger');
    await restored.dispose();
    await lab.start('ledger');
  }
});
