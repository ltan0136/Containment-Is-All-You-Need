import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { singleAgent, step, type Transport } from '../src/analysis/agent.ts';
import { observation } from '../src/analysis/features.ts';
import { capabilities } from '../src/cluster.ts';
import type { Config } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { cooldownMs, freshnessMs, leases, leaseUpgrade } from '../src/leases.ts';
import { client } from '../tools/client.ts';
import { status } from '../tools/status.ts';
import { deliverProposal, fixture } from './stack.ts';

const name = 'store-A17';
function post(c: Config, quantity: number, requestId: string = randomUUID()) {
  return call(c, 'gateway', 'client', '/v1/operations', {
    scope: name,
    ref: 'sale',
    action: 'export_members',
    requestId,
    quantity,
  });
}
const path = '/v1/proposals';

test('only opt-in scopes accept independently verifiable temporary pressure limits', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.start('gateway');
  const a = client(c, name, 'sale', 10);
  await a.core();
  const snapshot = async () =>
    observation.parse((await call(c, 'gateway', 'analyst', '/v1/observations/store-A17')).data);
  const initial = {
    scope: name,
    id: randomUUID(),
    request: 'tighten',
    observedAt: Date.now(),
    observation: await snapshot(),
  };
  const propose = (p: unknown) => deliverProposal(c, p);
  assert.equal((await propose(initial)).status, 403);
  assert.ok(!capabilities.control.includes('proposer'));
  assert.ok(!capabilities.detector.includes('proposer'));
  await lab.stop('gateway');
  c.autonomy = name;
  await lab.start('gateway');
  for (const role of ['analyst', 'executor', 'release', 'client', 'journal'] as const)
    assert.equal((await call(c, 'gateway', role, path, initial)).status, 403);
  for (const target of ['/v1/operations', '/v1/holds', '/v1/trials', '/v1/releases'])
    assert.equal((await call(c, 'gateway', 'proposer', target, {})).status, 403);
  assert.equal((await call(c, 'gateway', 'proposer', '/v1/observations/store-A17')).status, 403);
  assert.equal((await propose({ ...initial, scope: 'store-B03' })).status, 403);
  for (const field of ['action', 'duration', 'budget', 'command', 'score'])
    assert.equal((await propose({ ...initial, [field]: 'anything' })).status, 400);
  assert.deepEqual((await propose({ ...initial, observedAt: Date.now() })).data, {
    error: 'insufficient_pressure',
  });
  for (let i = 0; i < 3; i++) assert.equal((await post(c, 40)).status, 200);
  assert.deepEqual((await propose({ ...initial, observedAt: Date.now() })).data, {
    error: 'observation_changed',
  });
  const p = { ...initial, observation: await snapshot(), observedAt: Date.now() };
  assert.equal((await propose({ ...p, observedAt: Date.now() - freshnessMs - 1 })).status, 409);
  assert.equal((await propose({ ...p, observedAt: Date.now() + 30000 })).status, 409);
  const replies = await Promise.all([propose(p), propose(p), propose({ ...p, id: randomUUID() })]);
  const granted = replies.find((x) => x.status === 200);
  assert.ok(granted);
  const id = (granted.data as { id: string }).id;
  const saved = await propose({ ...p, id });
  assert.equal((saved.data as { replayed: boolean }).replayed, true);
  assert.equal((await propose({ ...p, id, observedAt: p.observedAt - 1 })).status, 409);
  assert.ok(replies.some((x) => x.status === 409));
  assert.equal((await post(c, 30, 'at-limit')).status, 200);
  await lab.stop('gateway');
  await lab.start('gateway');
  assert.equal((await post(c, 30, 'at-limit')).status, 200);
  assert.deepEqual((await post(c, 1)).data, { error: 'temporary_limit' });
  assert.equal((await a.core('continue', 'second')).status, 200);
  const peer = client(c, 'store-B03', 'normal', 30);
  await peer.core();
  assert.equal((await peer.sensitive()).status, 200);
  const target = { id: randomUUID(), scope: name, action: 'export_members' };
  assert.equal(
    (await call(c, 'gateway', 'executor', '/v1/holds', { ...target, ref: 'sale' })).status,
    200,
  );
  assert.deepEqual((await post(c, 1)).data, { error: 'scoped_hold' });
  assert.deepEqual((await propose({ ...p, id: randomUUID(), observedAt: Date.now() })).data, {
    error: 'already_held',
  });
});

test('a real planner can narrow an active window even when no controller or detector is running', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  c.autonomy = name;
  const decide = singleAgent();
  await lab.start('gateway');
  const channel: Transport = async (role, url, body) =>
    role === 'proposer' && url === path
      ? deliverProposal(c, body)
      : call(c, 'gateway', role, url, body);
  assert.deepEqual(await step(name, channel, decide), { decision: 'idle', submitted: false });
  const a = client(c, name, 'sale', 10);
  await a.core();
  for (let i = 0; i < 3; i++) await post(c, 40);
  const result = await step(name, channel, decide);
  assert.equal(result.status, 200);
  const report = await status({ ports: c.ports, gatewayKey: c.tokens.continuity });
  const current = report.rows.find((x) => x.scope === name)?.restriction;
  assert.ok(
    current?.temporaryUntil &&
      report.gateway.state === 'sampled' &&
      current.temporaryUntil > report.gateway.sampledAt,
  );
  assert.deepEqual(current.rolling, { jobs: 75, volume: 150 });
  assert.equal((await post(c, 31)).status, 423);
  assert.equal((await post(c, 30)).status, 200);
  assert.equal((await a.core('ok', 'essential')).status, 200);
});

test('limits expire at the exact boundary, replays never renew and the gateway imposes cooldown', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`${leaseUpgrade}CREATE TABLE holds(scope TEXT,released INTEGER);`);
    const sample = () => ({
      jobs: 3,
      volume: 120,
      previousJobs: 0,
      previousVolume: 0,
      refs: 1,
      peak: 3,
      core: 1,
      maxJobs: 100,
      maxVolume: 200,
    });
    const temporary = leases(db, name, sample);
    const now = 100000;
    const p = {
      scope: name,
      id: randomUUID(),
      request: 'tighten',
      observedAt: now,
      observation: sample(),
    };
    assert.throws(() => temporary.request({ ...p, observedAt: now + 1 }, now), /stale_proposal/);
    assert.throws(
      () => temporary.request({ ...p, observedAt: now - freshnessMs - 1 }, now),
      /stale_proposal/,
    );
    assert.equal(temporary.active(name, now), null);
    temporary.request(p, now);
    assert.equal(temporary.active(name, now + 14999)?.volume, 150);
    assert.equal(temporary.active(name, now + 15000), null);
    assert.equal(temporary.request(p, now + 15100).replayed, true);
    assert.equal(temporary.active(name, now + 15100), null);
    assert.throws(
      () =>
        temporary.request(
          { ...p, id: randomUUID(), observedAt: now + cooldownMs - 1 },
          now + cooldownMs - 1,
        ),
      /cooldown/,
    );
    assert.equal(
      temporary.request(
        { ...p, id: randomUUID(), observedAt: now + cooldownMs - freshnessMs },
        now + cooldownMs,
      ).replayed,
      false,
    );
  } finally {
    db.close();
  }
});
