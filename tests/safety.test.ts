import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { capabilities } from '../src/cluster.ts';
import type { Config, Scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { type Review, review } from '../src/review.ts';
import { signFreeze, signReview } from '../src/reviewer-keys.ts';
import { approveBoth, client } from '../tools/client.ts';
import { fixture } from './stack.ts';

const name = 'store-A17';
function channel(c: Config, scope: Scope = name) {
  const send = (path: string, body?: unknown) =>
    call(c, 'gateway', 'guardian', `/v1/safety/${path}`, body);
  function freeze(generation = 0) {
    const order = { scope, id: randomUUID(), generation, deadline: Date.now() + 60000 };
    return { order, proof: signFreeze(c.dir, order) };
  }
  const prepare = async (ref: string) => review.parse((await send('prepare', { scope, ref })).data);
  async function approved(r: Review) {
    const security = signReview(c.dir, 'security', r);
    const owner = signReview(c.dir, 'owner', r);
    const result = await call(c, 'ledger', 'receipt_reader', '/v1/attestations', r);
    assert.equal(result.status, 200);
    return { approval: { review: r, signatures: { security, owner } }, witness: result.data };
  }
  return { send, freeze, prepare, approved };
}

test('direct takeover persists without central services and preserves other scopes and original effects', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  c.autonomy = name;
  await lab.start('gateway');
  const target = client(c, name, 'sale', 41);
  const peer = client(c, 'store-B03', 'sale', 20);
  await target.core();
  await peer.core();
  await target.sensitive('old');
  const { send, freeze, prepare, approved } = channel(c);
  const order = freeze();
  assert.equal(capabilities.control.includes('guardian'), false);
  for (const role of ['executor', 'release', 'proposer', 'security', 'owner', 'client'] as const)
    assert.equal((await call(c, 'gateway', role, '/v1/safety/freeze', order)).status, 403);
  assert.equal(
    (await send('freeze', { ...order, order: { ...order.order, scope: 'store-B03' } })).status,
    403,
  );
  assert.equal((await send('freeze', freeze(1))).status, 409);
  const results = await Promise.all([send('freeze', order), send('freeze', order)]);
  assert.deepEqual(results.map((x) => (x.data as { replayed: boolean }).replayed).sort(), [
    false,
    true,
  ]);
  assert.equal((await target.sensitive('old')).status, 200);
  assert.equal((await target.sensitive()).status, 423);
  assert.equal((await target.core('sale2', 'sale2')).status, 200);
  assert.equal((await peer.sensitive()).status, 200);
  const bogus = { scope: name, ref: 'sale', action: 'export_members', id: randomUUID() };
  assert.equal((await call(c, 'gateway', 'executor', '/v1/holds', bogus)).status, 423);
  const sample = (await call(c, 'gateway', 'analyst', '/v1/observations/store-A17')).data;
  assert.equal(
    (
      await call(c, 'gateway', 'proposer', '/v1/proposals', {
        id: randomUUID(),
        scope: name,
        request: 'tighten',
        observation: sample,
        observedAt: Date.now(),
      })
    ).status,
    423,
  );
  await lab.stop('gateway');
  await lab.start('gateway');
  assert.equal((await target.sensitive()).status, 423);
  assert.equal((await send('prepare', { scope: name, ref: 'nothing' })).status, 404);
  await lab.start('ledger');
  await target.record();
  const draft = await prepare('sale');
  assert.equal(draft.exposure, 1);
  const signed = await approved(draft);
  const { security } = signed.approval.signatures;
  assert.equal(
    (
      await send('resume', {
        ...signed,
        approval: { review: draft, signatures: { owner: security, security } },
      })
    ).status,
    409,
  );
  assert.equal((await send('resume', await approved({ ...draft, exposure: 0 }))).status, 409);
  assert.equal((await target.sensitive()).status, 423);
  assert.equal((await send('resume', signed)).status, 200);
  const readback = (await send(name)).data as {
    manual: boolean;
    generation: number;
    usage: { jobs: number };
  };
  assert.equal(readback.manual, false);
  assert.equal(readback.generation, 2);
  assert.equal(readback.usage.jobs, 1);
  assert.equal((await target.sensitive()).status, 200);
  assert.equal((await send('freeze', freeze())).status, 409);
  assert.equal((await send('freeze', freeze(2))).status, 200);
  assert.equal((await send('resume', signed)).status, 200);
  assert.equal((await target.sensitive()).status, 423);
});

test('a completed takeover fences even previously tried central approvals and never clears independent holds', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = client(c, name, 'sale', 32);
  await a.record();
  await a.burst();
  const incident = await a.find((x) => x.state === 'review');
  const { send, freeze, approved, prepare } = channel(c);
  assert.ok(incident.review);
  const { id, action, scope, ref } = incident;
  const target = { id, scope, action };
  const proof = await approved(incident.review);
  const trial = () => call(c, 'gateway', 'executor', '/v1/trials', { target, ref, ...proof });
  const release = () =>
    call(c, 'gateway', 'release', '/v1/releases', { target, ref, approval: proof.approval });
  assert.equal((await trial()).status, 200);
  await lab.stop('control');
  assert.equal((await send('freeze', freeze())).status, 200);
  assert.equal((await release()).status, 423);
  const draft = await prepare('sale');
  assert.equal(draft.activeHolds, 1);
  assert.equal((await send('resume', await approved(draft))).status, 200);
  assert.equal((await release()).status, 409);
  assert.equal((await trial()).status, 409);
  assert.deepEqual((await a.sensitive()).data, { error: 'scoped_hold' });
  await lab.start('control');
  await approveBoth(c, incident);
  const held = await a.find((x) => x.state === 'conflict');
  assert.equal(held.reason, 'trial_failed');
  assert.equal(
    (await call(c, 'control', 'security', `/v1/incidents/${id}/rechecks`, { version: held.version }))
      .status,
    200,
  );
  const fresh = await a.find((x) => x.state === 'review');
  assert.equal(fresh.review?.generation, 2);
  await approveBoth(c, fresh);
  await a.find((x) => x.state === 'closed');
  assert.equal((await a.sensitive()).status, 200);
});
