import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Scope, scopes } from '../src/contracts.ts';
import { call, origin } from '../src/http.ts';
import { approveBoth, client, vote } from '../tools/client.ts';
import { alarm, detail, fixture } from './stack.ts';

const { lab, c, dispose } = fixture();
before(() => lab.startAll());
after(dispose);

test('capabilities are separate, and the API rejects browser cross-origin writes and extra fields', async () => {
  const r = await fetch(`${origin(c, 'control')}/v1/incidents`);
  assert.equal(r.status, 401);
  assert.equal((await call(c, 'control', 'observer', '/v1/alerts', alarm('a', 'b'))).status, 403);
  assert.equal((await call(c, 'gateway', 'client', '/v1/holds', {})).status, 403);
  assert.equal((await call(c, 'gateway', 'receipt_reader', '/v1/releases', {})).status, 403);
  assert.equal((await call(c, 'ledger', 'executor', '/v1/receipts', {})).status, 403);
  assert.equal((await call(c, 'gateway', 'journal', '/v1/operations', {})).status, 403);
  const headers = { 'content-type': 'application/json', origin: 'http://other.invalid' };
  const preflight = await fetch(`${origin(c, 'control')}/v1/alerts`, { method: 'OPTIONS', headers });
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  const invalid = { ...alarm('b', 'c'), role: 'owner' };
  assert.equal((await call(c, 'control', 'detector', '/v1/alerts', invalid)).status, 400);
});
test('wrong rule, low confidence, wildcard, wrong action and unknown scope cannot create cases', async () => {
  const send = (data: unknown) => call(c, 'control', 'detector', '/v1/alerts', data);
  const a = alarm('bad', 'bad');
  for (const data of [
    { ...a, rule: { id: '120104', level: 16 } },
    { ...a, rule: { ...a.rule, level: 11 } },
    { ...a, data: { ...a.data, action: 'checkout' } },
  ])
    assert.equal((await send(data)).status, 422);
  for (const scope of ['*', 'nowhere', '__proto__'])
    assert.equal((await send({ ...a, data: { ...a.data, scope } })).status, 400);
  assert.deepEqual((await call(c, 'control', 'observer', '/v1/incidents')).data, []);
});
test('concurrent identical writes produce one effect; changed payload and duplicate references are rejected', async () => {
  const a = client(c, 'store-B03', 'concurrent', 7800);
  const r = await Promise.all(Array.from({ length: 24 }, () => a.core('idempotent')));
  assert.ok(r.every((t) => t.status === 200));
  const results = r.map((t) => t.data as { seq: number; replayed: boolean });
  assert.equal(results.filter((t) => !t.replayed).length, 1);
  assert.equal(new Set(results.map((t) => t.seq)).size, 1);
  assert.equal((await a.core('idempotent', 'other')).status, 409);
  assert.equal((await a.core('different')).status, 409);
  assert.equal((await a.record()).status, 200);
  assert.equal((await a.record(7799)).status, 409);
});
test('two successful requests and a duplicate do not reach the detection threshold', async () => {
  const a = client(c, 'store-B03', 'sub-threshold', 123);
  await a.core();
  await a.sensitive('r1');
  await a.sensitive('r2');
  await a.sensitive('r2');
  await sleep(5 * c.interval);
  assert.deepEqual((await call(c, 'control', 'observer', '/v1/incidents')).data, []);
});
const pairs: [Scope, Scope, number][] = [
  ['store-A17', 'store-B03', 8640],
  ['merchant-M21', 'merchant-M42', 24000],
  ['account-U08', 'account-U91', 6],
  ['desk-F06', 'desk-F11', 0],
];
for (const [scope, peer, units] of pairs) {
  test(`${scope}: journal → hold → independent evidence → approvals → release`, async () => {
    const target = client(c, scope, 'order', units);
    const other = client(c, peer, 'peer', units);
    await target.burst();
    const held = await target.find((x) => x.state === 'waiting');
    assert.equal(held.action, scopes[scope].risk);
    assert.equal((await target.sensitive()).status, 423);
    assert.equal((await target.core('more', 'unrelated')).status, 200);
    assert.equal((await other.core()).status, 200);
    assert.equal((await other.sensitive()).status, 200);
    assert.equal((await vote(c, held, 'security')).status, 409);
    assert.equal((await target.record()).status, 200);
    const review = await target.find((x) => x.state === 'review');
    assert.equal((await vote(c, review, 'observer')).status, 403);
    const votes = await Promise.all([vote(c, review, 'owner'), vote(c, review, 'security')]);
    assert.deepEqual(votes.map((x) => x.status).sort(), [200, 409]);
    const current = (await detail(c, review.id)).x;
    const first = current.approvals[0];
    assert.equal((await vote(c, current, first)).status, 409);
    assert.equal((await target.sensitive()).status, 423);
    assert.equal((await vote(c, current, first === 'owner' ? 'security' : 'owner')).status, 200);
    const done = await target.find((x) => x.state === 'closed');
    assert.equal(done.reason, 'release_confirmed');
    const info = await detail(c, done.id);
    assert.equal(info.history.filter((e) => e.event === 'approval_recorded').length, 2);
    assert.equal(info.history.filter((e) => e.event === 'release_committed').length, 1);
    assert.ok(
      info.history.every(
        (e, i) => i === 0 || info.history[i - 1].snapshot.version <= e.snapshot.version,
      ),
    );
    const journal = await call(c, 'gateway', 'journal', '/v1/journal?after=0');
    const rows = journal.data as { scope: Scope; ref: string; action: string }[];
    assert.equal(
      rows.filter((t) => t.scope === scope && t.ref === 'order' && t.action === held.action).length,
      3,
      'trial left no durable job',
    );
    assert.equal((await target.sensitive()).status, 200);
    const retired = { id: done.id, scope, action: held.action, ref: 'order' };
    assert.equal((await call(c, 'gateway', 'executor', '/v1/holds', retired)).status, 409);
  });
}
test('two holds on the same action are reference-counted and duplicate detector delivery is harmless', async () => {
  const t = client(c, 'store-A17', 'two', 1234);
  await t.core();
  await t.record();
  const post = (a: unknown) => call(c, 'control', 'detector', '/v1/alerts', a);
  const a = alarm('dup-alert', 'two');
  const results = await Promise.all(Array.from({ length: 10 }, () => post(a)));
  assert.ok(results.every((r) => r.status === 202));
  assert.equal(new Set(results.map((r) => (r.data as { id: string }).id)).size, 1);
  assert.equal((await post(alarm('dup-alert', 'changed'))).status, 409);
  const x = await t.find((x) => x.state === 'review');
  const t2 = client(c, 'store-A17', 'second', 4321);
  await t2.core();
  await t2.record();
  await post(alarm('parallel', 'second'));
  const y = await t2.find((y) => y.state === 'review');
  await approveBoth(c, x);
  const partial = await t.find((i) => i.state === 'closed');
  assert.equal(partial.reason, 'closed_other_holds_remain');
  assert.equal((await t.sensitive()).status, 423);
  await approveBoth(c, y);
  await t2.find((j) => j.state === 'closed');
  assert.equal((await t.sensitive()).status, 200);
});
test('mismatched account data cannot be approved, edited away or silently retried', async () => {
  const t = client(c, 'desk-F06', 'leak', 0);
  await t.record(1);
  await t.burst();
  const x = await t.find((i) => i.state === 'conflict');
  assert.equal(x.expected, 0);
  assert.equal(x.actual, 1);
  assert.equal((await vote(c, x, 'owner')).status, 409);
  assert.equal((await t.record(0)).status, 409);
  assert.equal((await t.sensitive()).status, 423);
  const res = await fetch(`${origin(c, 'control')}/metrics`, {
    headers: { authorization: `Bearer ${c.tokens.observer}` },
  });
  assert.equal(res.status, 200);
  const metrics = await res.text();
  assert.match(metrics, /boundary_incidents\{state="conflict"\} 1/);
  assert.doesNotMatch(metrics, /desk-F06|leak/);
});
