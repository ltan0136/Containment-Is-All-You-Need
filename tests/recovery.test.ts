import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { budgetSnapshot } from '../src/assets.ts';
import type { Config } from '../src/contracts.ts';
import { call, origin, PeerTimeout } from '../src/http.ts';
import { approveBoth, client, vote } from '../tools/client.ts';
import { detail, fixture } from './stack.ts';

const { lab, c, dispose } = fixture();
let viaProxy: Config;
let discardHold = false;
let discardRelease = false;
let failTrial = false;
let dropped = 0;
let stallReply: 'headers' | 'body' | undefined;
let stalled = 0;
// Test-only gateway link for the controller and the refund client. Dropped write replies follow commits.
const proxy = createServer(async (req, res) => {
  try {
    const body: Buffer[] = [];
    for await (const chunk of req) body.push(chunk);
    const path = req.url ?? '';
    if (path === '/v1/trials' && failTrial) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    const response = await fetch(origin(c, 'gateway') + path, {
      method: req.method,
      body: req.method === 'POST' ? Buffer.concat(body) : undefined,
      headers: { authorization: req.headers.authorization ?? '', 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(1200),
    });
    const data = await response.text();
    if (
      stallReply &&
      (path === '/v1/operations' || path === '/v1/budgets/merchant-M42') &&
      response.status === 200
    ) {
      stalled++;
      if (stallReply === 'body') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write(data.slice(0, 1));
      }
      // The client deadline closes this connection. The gateway has already committed.
      return;
    }
    if (
      response.status === 200 &&
      ((discardHold && path === '/v1/holds') || (discardRelease && path === '/v1/releases'))
    ) {
      dropped++;
      res.destroy();
      return;
    }
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(data);
  } catch {
    res.destroy();
  }
});
before(async () => {
  await lab.start('gateway');
  await lab.start('ledger');
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const addr = proxy.address();
  assert.ok(addr && typeof addr === 'object');
  viaProxy = { ...c, ports: { ...c.ports, gateway: addr.port } };
  await lab.start('control', viaProxy);
  viaProxy.ports.control = c.ports.control;
  await lab.start('detector');
});
after(async () => {
  proxy.closeAllConnections();
  proxy.close();
  await dispose();
});
test('durable detector outbox replays across a controller outage and a detector restart', async () => {
  await lab.stop('control');
  const t = client(c, 'store-A17', 'outage', 145);
  await t.burst();
  await sleep(6 * c.interval);
  await lab.stop('detector');
  await lab.start('detector');
  await lab.start('control', viaProxy);
  const x = await t.find((i) => i.state === 'waiting');
  assert.equal((await t.sensitive()).status, 423);
  await t.record();
  const ready = await t.find((i) => i.state === 'review');
  assert.equal(ready.id, x.id);
  await approveBoth(c, ready);
  await t.find((i) => i.state === 'closed');
  const all = await call(c, 'control', 'observer', '/v1/incidents');
  assert.equal((all.data as unknown[]).length, 1);
});
test('dropped acknowledgements, controller crash, restart and release readback', async () => {
  const t = client(c, 'store-A17', 'lost', 101);
  discardHold = true;
  await t.record();
  await t.burst();
  const queued = await t.find((x) => x.state === 'queued' && x.attempts > 0);
  assert.ok(dropped >= 1);
  assert.equal((await t.sensitive()).status, 423);
  assert.equal((await vote(c, queued, 'security')).status, 409);
  await lab.stop('control');
  await lab.stop('gateway');
  await lab.start('gateway');
  assert.equal((await t.sensitive()).status, 423);
  assert.equal((await t.core('during-outage', 'other')).status, 200);
  discardHold = false;
  await lab.start('control', viaProxy);
  const ready = await t.find((x) => x.state === 'review');
  assert.equal(ready.id, queued.id);
  const before = dropped;
  discardRelease = true;
  await approveBoth(c, ready);
  const closed = await t.find((x) => x.state === 'closed');
  discardRelease = false;
  assert.equal(dropped, before + 1);
  assert.equal((await t.sensitive()).status, 200);
  const log = (await detail(c, closed.id)).history;
  assert.equal(log.filter((e) => e.event === 'hold_confirmed').length, 1);
  assert.equal(log.filter((e) => e.event === 'release_committed').length, 1);
  assert.ok(
    log.some((e) => e.event === 'peer_or_policy_unavailable' && e.snapshot.state === 'releasing'),
  );
});
test('a stopped ledger cannot count as matching evidence', async () => {
  const t = client(c, 'merchant-M21', 'down', 140);
  await lab.stop('ledger');
  await t.burst();
  const i = await t.find((x) => x.state === 'checking' && x.attempts > 0);
  assert.equal((await vote(c, i, 'owner')).status, 409);
  assert.equal((await t.sensitive()).status, 423);
  await lab.start('ledger');
  await t.record();
  const ready = await t.find((x) => x.state === 'review');
  await approveBoth(c, ready);
  await t.find((x) => x.state === 'closed');
});
test('attempted trial rejected by downstream leaves hold and invalidates approvals', async () => {
  const t = client(c, 'account-U08', 'trial', 2);
  await t.record();
  await t.burst();
  const x = await t.find((i) => i.state === 'review');
  failTrial = true;
  await approveBoth(c, x);
  const failed = await t.find((i) => i.state === 'conflict');
  failTrial = false;
  assert.deepEqual(failed.approvals, []);
  assert.equal(failed.reason, 'trial_failed');
  const path = `/v1/incidents/${failed.id}/rechecks`;
  assert.equal(
    (await call(c, 'control', 'security', path, { version: failed.version, ticket: 'ADJ-4444' }))
      .status,
    409,
  );
  assert.equal((await call(c, 'control', 'security', path, { version: failed.version })).status, 200);
  const next = await t.find((i) => i.state === 'review');
  assert.deepEqual(next.approvals, []);
  assert.equal((await vote(c, x, 'owner')).status, 409);
  assert.equal((await t.sensitive()).status, 423);
  await approveBoth(c, next);
  await t.find((i) => i.state === 'closed');
  assert.equal((await t.sensitive()).status, 200);
});
test('expired reviews cannot be replayed after a fresh evidence check', async () => {
  await lab.stop('control');
  await lab.start('control', { ...viaProxy, approvalMs: 1000 });
  const t = client(c, 'desk-F11', 'expire', 0);
  await t.record();
  await t.burst();
  const x = await t.find((i) => i.state === 'review');
  assert.equal((await vote(c, x, 'owner')).status, 200);
  const renewed = await t.find((i) => i.state === 'review' && i.deadline !== x.deadline);
  assert.deepEqual(renewed.approvals, []);
  assert.equal((await vote(c, x, 'security')).status, 409);
  assert.equal((await t.sensitive()).status, 423);
});

test('a deadline before headers or during a refund reply never implies a denied write', async () => {
  const scope = 'merchant-M42';
  const read = async () => {
    const r = await call(c, 'gateway', 'executor', `/v1/budgets/${scope}`);
    assert.equal(r.status, 200);
    const budget = budgetSnapshot(scope, r.data);
    assert.ok(budget);
    return { jobs: budget.usage.jobs, volume: budget.usage.volume };
  };
  const expected = await read();
  for (const phase of ['headers', 'body'] as const) {
    const ref = `bill-${phase}`;
    const key = `refund-${phase}`;
    const units = 2250;
    const target = client(c, scope, ref, units);
    assert.equal((await target.core()).status, 200);
    const prior = stalled;
    stallReply = phase;
    try {
      const check = (method: 'GET' | 'POST') => (e: unknown) => {
        assert.ok(e instanceof PeerTimeout);
        assert.equal(e.phase, phase);
        const outcome = method === 'GET' ? 'unavailable' : 'unknown';
        assert.equal(e.outcome, outcome);
        assert.equal(
          e.message,
          `gateway ${method} timed out after ${c.timeout} ms waiting for ${phase}. Outcome ${outcome}.`,
        );
        return true;
      };
      await Promise.all([
        assert.rejects(client(viaProxy, scope, ref, units).sensitive(key), check('POST')),
        assert.rejects(call(viaProxy, 'gateway', 'executor', `/v1/budgets/${scope}`), check('GET')),
      ]);
    } finally {
      stallReply = undefined;
    }
    assert.equal(stalled, prior + 2);
    expected.jobs++;
    expected.volume += units;
    assert.deepEqual(await read(), expected);
    await lab.stop('gateway');
    await lab.start('gateway');
    assert.deepEqual(await read(), expected);
    const retry = await target.sensitive(key);
    assert.equal(retry.status, 200);
    assert.equal((retry.data as { replayed: boolean }).replayed, true);
    assert.equal((await client(c, scope, 'changed', units).sensitive(key)).status, 409);
    assert.deepEqual(await read(), expected);
  }
});
