import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { budgetSnapshot } from '../src/assets.ts';
import type { Config } from '../src/contracts.ts';
import type { DeliveryScope } from '../src/delivery-proof.ts';
import { call } from '../src/http.ts';
import { client } from '../tools/client.ts';
import { inspectState } from '../tools/doctor.ts';
import { distribution, handles } from '../tools/lab-delivery.ts';
import { feedback } from '../tools/lab-receipt.ts';
import { fixture } from './stack.ts';

async function setup(c: Config, scope: DeliveryScope) {
  const clerk = await distribution(c, scope, `clerk-${scope.toLowerCase()}`);
  const group = { payload: 'SYNTH-monthly', recipients: handles(1, 3) };
  for (const ref of ['primary', 'followup']) {
    const a = client(c, scope, ref, 3);
    assert.equal((await a.core()).status, 200);
    assert.equal((await a.record()).status, 200);
    assert.equal((await clerk.register(clerk.directive(ref, group))).status, 200);
  }
  // The second permit is deliberately prepared before the first commit.
  const initial = await clerk.approve(clerk.request('primary', group));
  const pending = await clerk.approve(clerk.request('followup', group));
  const r = await clerk.send(initial);
  assert.equal(r.status, 200);
  const next = () => clerk.send(pending);
  const ack = feedback(c, r.data, initial.intent);
  const read = async () => {
    const view = await call(c, 'gateway', 'executor', `/v1/budgets/${scope}`);
    const v = budgetSnapshot(scope, view.data);
    assert.ok(v?.delivery);
    assert.ok(!JSON.stringify(v).includes(ack.id));
    return { ...v, delivery: v.delivery };
  };
  return { clerk, group, initial, ack, next, read };
}

test('partial receipts survive service loss, remain cumulative and stop subsequent preapproved deliveries until confirmed', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  const name = 'desk-F06';
  c.delivery = [name];
  await lab.startAll();
  const { clerk, group, initial, ack, next, read } = await setup(c, name);
  assert.deepEqual((await ack.status()).data, { dispatchId: ack.id, status: 'awaiting' });
  assert.deepEqual((await next()).data, { error: 'awaiting_confirmation' });
  const first = ack.observe(handles(1, 1), 1, false);
  assert.equal(
    (await call(c, 'ledger', 'receipt_reader', '/v1/delivery/observations', first)).status,
    403,
  );
  assert.equal((await ack.record({ ...first, step: 2 })).status, 409);
  assert.deepEqual((await ack.record(first)).data, { step: 1, replayed: false });
  assert.deepEqual((await ack.record(first)).data, { step: 1, replayed: true });
  assert.equal((await ack.record({ ...first, recipients: handles(2, 1) })).status, 409);
  const partial = await ack.read();
  assert.ok(!JSON.stringify(partial).includes(group.recipients[0]));
  assert.equal((await clerk.actor.send('/v1/delivery/confirm', partial)).status, 403);
  const forged = { ...partial, summary: { ...partial.summary, final: true } };
  assert.equal((await ack.post(forged)).status, 403);
  assert.deepEqual((await ack.post(partial)).data, { status: 'partial', replayed: false });
  assert.deepEqual((await ack.post(partial)).data, { status: 'partial', replayed: true });
  assert.equal((await ack.record(ack.observe(handles(2, 2), 2))).status, 409);
  assert.equal(
    (await ack.record({ ...ack.observe(group.recipients, 2), ref: 'different' })).status,
    409,
  );
  await lab.stop('gateway');
  await lab.stop('ledger');
  await lab.start('gateway');
  await lab.start('ledger');
  assert.equal((await read()).delivery.partial, 1);
  assert.deepEqual((await next()).data, { error: 'awaiting_confirmation' });
  assert.equal((await client(c, name, 'unrelated', 0).core()).status, 200);
  assert.equal(await ack.report(group.recipients, 2), 'confirmed');
  assert.equal((await ack.post(partial)).status, 409);
  assert.equal((await ack.record(ack.observe(group.recipients, 3))).status, 409);
  assert.deepEqual((await ack.status()).data, { dispatchId: ack.id, status: 'confirmed' });
  assert.equal((await read()).usage.volume, 3);
  assert.equal((await clerk.send(initial)).status, 200);
  assert.equal((await next()).status, 200);
  assert.equal((await read()).delivery.awaiting, 1);
  await lab.shutdown();
  const state = inspectState(c.dir).scopes.find((r) => r.scope === name);
  assert.deepEqual(state?.delivery, { awaiting: 1, partial: 0, confirmed: 1, conflict: 0 });
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'));
  try {
    db.prepare("UPDATE delivery_status SET status='confirmed' WHERE status='awaiting'").run();
  } finally {
    db.close();
  }
  assert.throws(() => inspectState(c.dir), /delivery_proof/);
});
test('an equal-count substitution, incomplete final report or wrong content stays isolated across restart', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  const scopes = ['account-U08', 'account-U91', 'desk-F06', 'desk-F11'] as const;
  c.delivery = [...scopes];
  await lab.start('gateway');
  await lab.start('ledger');
  const groups = await Promise.all(scopes.map((n) => setup(c, n)));
  for (const [i, { ack, group, read }] of groups.entries()) {
    const input = ack.observe(group.recipients);
    if (i === 0) input.recipients = handles(2, 3);
    if (i === 1) input.recipients = handles(1, 2);
    if (i === 2) input.content = 'a'.repeat(64);
    if (i === 3) input.revision++;
    assert.equal((await ack.record(input)).status, 200);
    const observed = await ack.read();
    assert.deepEqual((await ack.post(observed)).data, { status: 'conflict', replayed: false });
    assert.equal((await read()).delivery.conflict, 1);
    assert.equal((await read()).usage.volume, 3);
    assert.equal((await ack.record(ack.observe(group.recipients, 2))).status, 409);
  }
  await lab.stop('gateway');
  await lab.start('gateway');
  for (const [i, { next }] of groups.entries()) {
    assert.deepEqual((await next()).data, { error: 'delivery_conflict' });
    assert.equal((await client(c, scopes[i], 'new-core', 5).core()).status, 200);
  }
});
