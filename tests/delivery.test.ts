import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { Config } from '../src/contracts.ts';
import { type DeliveryScope, type Selection, sourceMs } from '../src/delivery-proof.ts';
import { call } from '../src/http.ts';
import { gateway } from '../src/services/gateway.ts';
import { client } from '../tools/client.ts';
import { inspectState } from '../tools/doctor.ts';
import { channel } from '../tools/lab-authority.ts';
import { distribution, handles } from '../tools/lab-delivery.ts';
import { feedback } from '../tools/lab-receipt.ts';
import { bookingFor, namedClient } from '../tools/lab-reserve.ts';
import { fixture } from './stack.ts';

const bank = 'desk-F06',
  social = 'account-U08';
type Sender = Awaited<ReturnType<typeof distribution>>;
const roster = { payload: 'SYNTH-report-41', recipients: handles(1, 3) };
const selected = { payload: roster.payload, recipients: handles(1, 2) };

async function seed(
  c: Config,
  scope: DeliveryScope,
  s: Sender,
  ref: string,
  source: Selection = roster,
) {
  const a = client(c, scope, ref, source.recipients.length);
  assert.equal((await a.core()).status, 200);
  assert.equal((await a.record()).status, 200);
  const input = s.directive(ref, source);
  assert.equal((await s.register(input)).status, 200);
  return { input, a };
}
async function budget(c: Config, scope: DeliveryScope) {
  const r = await call(c, 'gateway', 'executor', `/v1/budgets/${scope}`);
  assert.equal(r.status, 200);
  return r.data as {
    deliveryRequired: boolean;
    usage: { jobs: number; volume: number };
    reserved: { jobs: number; volume: number };
  };
}
test('bank delivery requires a current owner source, exact two-party approval and receipt, even across a restart', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  c.delivery = [bank];
  await lab.start('gateway');
  await lab.start('ledger');
  const s = await distribution(c, bank, 'report-clerk');
  const ref = 'report-41';
  const { input, a } = await seed(c, bank, s, ref);
  assert.deepEqual((await a.sensitive()).data, { error: 'delivery_required' });
  assert.deepEqual((await s.register(input)).data, { revision: 1, replayed: true });
  assert.equal((await s.actor.send('/v1/delivery/sources', input)).status, 403);
  assert.equal((await s.register({ ...input, source: { ...input.source, revision: 2 } })).status, 403);
  assert.equal((await s.register(s.directive(ref, roster, 3))).status, 409);
  // These processes can differ by a few milliseconds. Exercise the exact
  // expiry boundary on one controlled clock below.
  const expired = await s.register(s.directive(ref, roster, 2, 1));
  assert.equal(expired.status, 409);
  assert.deepEqual(expired.data, { error: 'invalid_source_lifetime' });
  const request = s.request(ref, selected);
  const approved = await s.approve(request);
  assert.equal((await call(c, 'gateway', 'client', '/v1/delivery/commit', approved)).status, 403);
  const alt = await namedClient(c, bank, 'other-clerk');
  assert.equal((await alt.send('/v1/delivery/commit', approved)).status, 403);
  assert.equal((await s.actor.job(request.job)).status, 403);
  assert.equal(
    (
      await s.send({
        ...approved,
        signatures: { owner: approved.signatures.owner, security: approved.signatures.owner },
      })
    ).status,
    403,
  );
  const next = { ...roster, payload: 'SYNTH-report-42' };
  assert.equal((await s.register(s.directive(ref, next, 2))).status, 200);
  assert.deepEqual((await s.send(approved)).data, { error: 'content_changed' });
  assert.equal((await s.register(input)).status, 409);
  const fresh = await s.approve(s.request(ref, { ...selected, payload: next.payload }));
  assert.equal((await s.send({ ...fresh, witness: approved.witness })).status, 403);
  assert.equal(
    (await s.send({ ...fresh, selection: { ...fresh.selection, recipients: handles(2, 2) } })).status,
    409,
  );
  assert.equal(
    (await s.send({ ...fresh, selection: { ...fresh.selection, recipients: handles(3, 2) } })).status,
    409,
  );
  assert.equal(
    (await s.send({ ...fresh, selection: { ...fresh.selection, recipients: handles(1, 1) } })).status,
    400,
  );
  assert.equal((await budget(c, bank)).usage.jobs, 0);
  const replies = await Promise.all(Array.from({ length: 8 }, () => s.send(fresh)));
  assert.ok(replies.every((r) => r.status === 200));
  assert.equal(replies.filter((r) => !(r.data as { replayed: boolean }).replayed).length, 1);
  await lab.stop('gateway');
  delete c.delivery;
  await lab.start('gateway');
  assert.ok((await budget(c, bank)).deliveryRequired);
  assert.equal((await a.sensitive()).status, 403);
  assert.equal((await s.send(fresh)).status, 200);
  assert.equal(
    (await s.send({ ...fresh, selection: { ...fresh.selection, recipients: handles(2, 2) } })).status,
    409,
  );
  assert.equal((await alt.send('/v1/delivery/commit', fresh)).status, 403);
  assert.deepEqual((await s.prepare(s.request(ref, fresh.selection))).data, {
    error: 'already_distributed',
  });
  const { usage } = await budget(c, bank);
  assert.equal(usage.jobs, 1);
  assert.equal(usage.volume, 2);
  assert.equal((await client(c, bank, 'report-43', 0).core()).status, 200);
  assert.equal((await s.register(s.directive('report-43', roster))).status, 409);
  const raw = await call(c, 'gateway', 'journal', '/v1/journal?after=0');
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
  try {
    const audit = JSON.stringify([
      raw.data,
      db.prepare('SELECT * FROM access_log').all(),
      db.prepare('SELECT * FROM deliveries').all(),
    ]);
    for (const value of [fresh.selection.payload, ...roster.recipients, fresh.signatures.owner])
      assert.ok(!audit.includes(value));
  } finally {
    db.close();
  }
});
test('source registration rejects the exact expiry instant and honors the lifetime ceiling', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  c.delivery = [bank];
  await lab.start('gateway');
  const clerk = await distribution(c, bank, 'expiry-clerk');
  const ref = 'source-boundary';
  assert.equal((await client(c, bank, ref, 3).core()).status, 200);
  await lab.stop('gateway');
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const app = gateway(c);
  const submit = (expires: number, revision = 1) =>
    app.inject({
      method: 'POST',
      url: '/v1/delivery/sources',
      headers: { host: '127.0.0.1:8411', authorization: `Bearer ${c.tokens.registrar}` },
      payload: clerk.directive(ref, roster, revision, expires),
    });
  try {
    for (const expires of [now - 1, now, now + sourceMs + 1]) {
      const r = await submit(expires);
      assert.equal(r.statusCode, 409);
      assert.deepEqual(r.json(), { error: 'invalid_source_lifetime' });
    }
    assert.equal((await submit(now + 1)).statusCode, 200);
    assert.equal((await submit(now + sourceMs, 2)).statusCode, 200);
  } finally {
    await app.close();
  }
});

test('withdrawal affects queued campaigns across references, without changing core service or another account', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  c.delivery = [social, 'account-U91'];
  await lab.start('gateway');
  await lab.start('ledger');
  const s = await distribution(c, social, 'campaign-clerk');
  const other = await distribution(c, 'account-U91', 'other-account');
  await seed(c, social, s, 'post');
  await seed(c, social, s, 'second');
  await seed(c, 'account-U91', other, 'post');
  const prepared = await s.approve(s.request('post', selected));
  const queued = await s.approve(s.request('second', selected));
  const elsewhere = await other.approve(other.request('post', selected));
  for (const recipients of [
    [...selected.recipients].reverse(),
    [roster.recipients[0], roster.recipients[0]],
    [],
    ['address@example.invalid'],
  ]) {
    assert.equal((await s.prepare(s.request('post', { ...selected, recipients }))).status, 400);
  }
  assert.deepEqual((await s.withdraw(roster.recipients[0])).data, { withdrawn: true, replayed: false });
  assert.deepEqual((await s.withdraw(roster.recipients[0])).data, { withdrawn: true, replayed: true });
  await lab.stop('gateway');
  await lab.start('gateway');
  for (const data of [prepared, queued])
    assert.deepEqual((await s.send(data)).data, { error: 'recipient_not_authorized' });
  assert.equal((await other.send(elsewhere)).status, 200);
  assert.equal((await s.register(s.directive('post', roster, 2))).status, 200);
  assert.equal((await s.prepare(s.request('post', selected))).status, 409);
  const reduced = await s.approve(s.request('post', { ...selected, recipients: handles(2, 1) }));
  assert.equal((await s.send(reduced)).status, 200);
  assert.equal((await budget(c, social)).usage.volume, 1);
  assert.equal((await client(c, social, 'new', 5).core()).status, 200);
  await lab.start('control');
  await lab.start('detector');
  await lab.shutdown();
  const stopped = inspectState(c.dir);
  assert.equal(stopped.scopes.find((s) => s.scope === social)?.volume, 1);
  assert.ok(!JSON.stringify(stopped).includes(roster.recipients[0]));
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'));
  try {
    db.prepare('UPDATE operations SET exposure=3 WHERE scope=? AND units IS NULL').run(social);
  } finally {
    db.close();
  }
  assert.throws(() => inspectState(c.dir), /operation_volume/);
});
test('reserved work cannot escape delivery review, holds or manual takeover, even after handback', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  c.delivery = [bank, social];
  c.reserve = bank;
  await lab.start('gateway');
  await lab.start('ledger');
  const s = await distribution(c, bank, 'desk-clerk');
  await seed(c, bank, s, 'reserved');
  const request = s.request('reserved', selected);
  const capacity = await bookingFor(c, s.actor, request.job);
  assert.equal((await s.actor.submit(capacity)).status, 200);
  assert.equal((await s.actor.job(request.job)).status, 403);
  const permit = await s.approve(request);
  assert.equal(
    (await s.send({ ...permit, selection: { ...selected, payload: 'SYNTH-other' } })).status,
    409,
  );
  assert.equal((await budget(c, bank)).reserved.volume, 2);
  assert.equal((await s.send(permit)).status, 200);
  assert.equal((await budget(c, bank)).reserved.volume, 0);
  const account = await distribution(c, social, 'community-desk');
  await seed(c, social, account, 'notice');
  const approved = await account.approve(account.request('notice', selected));
  const safety = channel(c, social);
  assert.equal((await safety.send('freeze', safety.freeze())).status, 200);
  assert.deepEqual((await account.send(approved)).data, { error: 'manual_takeover' });
  assert.equal((await client(c, social, 'unrelated', 1).core()).status, 200);
  assert.equal((await account.withdraw(roster.recipients[2])).status, 200);
  const resume = await safety.approved(await safety.prepare('notice'));
  assert.equal((await safety.send('resume', resume)).status, 200);
  assert.deepEqual((await account.send(approved)).data, { error: 'delivery_changed' });
  const fresh = await account.approve(account.request('notice', selected));
  const hold = { scope: social, ref: 'notice', id: randomUUID(), action: 'broadcast' };
  assert.equal((await call(c, 'gateway', 'executor', '/v1/holds', hold)).status, 200);
  assert.deepEqual((await account.send(fresh)).data, { error: 'scoped_hold' });
  assert.equal((await budget(c, social)).usage.jobs, 0);
});
test('source and statement must agree with the gateway anchor and selected count', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  c.delivery = [bank];
  await lab.start('gateway');
  await lab.start('ledger');
  const s = await distribution(c, bank, 'restricted-desk');
  const report = client(c, bank, 'no-receipt', 3);
  const source = s.directive('no-receipt', roster);
  assert.equal((await s.register(source)).status, 409);
  assert.equal((await report.core()).status, 200);
  assert.equal((await s.register(source)).status, 200);
  const req = s.request('no-receipt', selected);
  const r = await s.prepare(req);
  assert.equal(r.status, 200);
  const attest = () => call(c, 'ledger', 'receipt_reader', '/v1/delivery-attestations', r.data);
  assert.deepEqual((await attest()).data, { error: 'missing_receipt' });
  assert.equal((await report.record(2)).status, 200);
  assert.deepEqual((await attest()).data, { error: 'receipt_conflict' });
  assert.equal((await s.prepare({ ...req, job: { ...req.job, quantity: 1 } })).status, 400);
  assert.equal((await budget(c, bank)).usage.jobs, 0);
  const plain = await distribution(c, 'desk-F11', 'unenrolled-desk');
  assert.deepEqual((await plain.register(plain.directive('a', roster))).data, {
    error: 'delivery_disabled',
  });
});

test('delivery still spends the gateway window and never re-opens a reference sent before enrollment', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.start('gateway');
  await lab.start('ledger');
  const legacy = client(c, bank, 'legacy', 1);
  assert.equal((await legacy.core()).status, 200);
  assert.equal((await legacy.sensitive()).status, 200);
  await lab.stop('gateway');
  c.delivery = [bank];
  await lab.start('gateway');
  const s = await distribution(c, bank, 'budget-desk');
  const selection = { ...selected, recipients: handles(1, 1) };
  assert.deepEqual((await s.register(s.directive('legacy', selection))).data, {
    error: 'already_distributed',
  });
  for (const [n, size] of [5, 4, 2].entries()) {
    const ref = `batch-${n}`,
      group = { ...selected, recipients: handles(1, size) };
    await seed(c, bank, s, ref, group);
    const req = s.request(ref, group);
    if (!n) {
      const before = await s.approve(req);
      assert.equal((await s.register(s.directive(ref, group, 2))).status, 200);
      assert.deepEqual((await s.send(before)).data, { error: 'delivery_changed' });
    }
    const packet = await s.approve(req);
    const response = await s.send(packet);
    if (n < 2) {
      assert.equal(response.status, 200);
      assert.equal(
        await feedback(c, response.data, packet.intent).report(group.recipients),
        'confirmed',
      );
    } else assert.deepEqual(response.data, { error: 'window_limit' });
  }
  assert.equal((await budget(c, bank)).usage.volume, 10);
  assert.equal((await client(c, bank, 'in-service', 1).core()).status, 200);
});
