import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call } from '../src/http.ts';
import { signReview } from '../src/reviewer-keys.ts';
import { approveBoth, client, vote } from '../tools/client.ts';
import { alarm, detail, fixture } from './stack.ts';

test('correlation preserves independent evidence, invalidates votes, and never reopens closed cases', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = client(c, 'store-A17', 'events', 40);
  await a.core();
  await a.record();
  await a.sensitive();
  const send = (id: string) => call(c, 'control', 'detector', '/v1/alerts', alarm(id, 'events'));
  await send('first');
  const x = await a.find((i) => i.state === 'review');
  assert.ok(x.review);
  assert.equal(x.review.unit, 'member_rows');
  assert.equal(x.review.exposure, 1);
  const path = `/v1/incidents/${x.id}/approvals`;
  const old = signReview(c.dir, 'security', x.review);
  assert.equal(
    (await call(c, 'control', 'owner', path, { version: x.version, proof: old })).status,
    409,
  );
  assert.equal((await vote(c, x, 'security')).status, 200);
  assert.deepEqual((await send('first')).data, { id: x.id, replayed: true });
  assert.deepEqual((await detail(c, x.id)).x.approvals, ['security']);
  assert.deepEqual((await send('next')).data, { id: x.id, replayed: false });
  const y = await a.find((i) => i.state === 'review' && i.signalCount === 2);
  assert.deepEqual(y.approvals, []);
  assert.equal(
    (await call(c, 'control', 'security', path, { version: y.version, proof: old })).status,
    409,
  );
  await lab.stop('control');
  await lab.start('control');
  assert.deepEqual((await send('next')).data, { id: x.id, replayed: true });
  const d = await call(c, 'control', 'observer', `/v1/incidents/${x.id}`);
  assert.deepEqual(
    (d.data as { signals: { signal_id: string }[] }).signals.map((s) => s.signal_id),
    ['next', 'first'],
  );
  await approveBoth(c, y);
  await a.find((i) => i.state === 'closed');
  assert.notEqual(((await send('later')).data as { id: string }).id, x.id);
});

test('gateway independently checks both reviewers, expiry, anchor and measured impact', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = client(c, 'store-A17', 'impact', 137);
  await a.record();
  await a.burst();
  const x = await a.find((i) => i.state === 'review');
  const facts = x.review;
  assert.ok(facts);
  const target = { id: x.id, scope: x.scope, action: x.action };
  const witness = (await call(c, 'ledger', 'receipt_reader', '/v1/attestations', facts)).data;
  const trial = async (review: typeof facts, mix = false) => {
    const security = signReview(c.dir, 'security', review);
    const owner = mix ? security : signReview(c.dir, 'owner', review);
    return call(c, 'gateway', 'executor', '/v1/trials', {
      target,
      ref: x.ref,
      witness,
      approval: { review, signatures: { security, owner } },
    });
  };
  for (const patch of [{ deadline: 1 }, { units: 138 }, { exposure: 0 }, { jobs: 2 }, { ref: 'other' }])
    assert.equal((await trial({ ...facts, ...patch })).status, 409);
  assert.equal((await trial(facts, true)).status, 409);
  assert.equal((await a.sensitive()).status, 423);
  await approveBoth(c, x);
  await a.find((i) => i.state === 'closed');
  assert.equal((await a.sensitive()).status, 200);
});
