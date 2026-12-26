import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { call } from '../src/http.ts';
import { incoming } from '../src/integrations/wazuh.ts';
import { client } from '../tools/client.ts';
import { replay } from '../tools/replay.ts';
import { detail, fixture } from './stack.ts';

const { lab, c, dispose } = fixture();
before(() => lab.startAll());
after(dispose);
const endpoint = '/v1/integrations/wazuh';
const send = (v: unknown) => call(c, 'control', 'wazuh', endpoint, v);
const sample = (ref: string) => ({
  id: '1234567890.44812',
  agent: { id: '001' },
  rule: { id: '120101', level: 14 },
  timestamp: new Date().toISOString().replace('Z', '+0000'),
  data: { boundary: { ref } },
  full_log: 'UNRETAINED_PAYLOAD',
});

test('historical replay reports only bounded counts and distinguishes collisions from duplicates', () => {
  const data = readFileSync('examples/wazuh.ndjson', 'utf8');
  const r = replay(`${data}\nBROKEN\n${'x'.repeat(16385)}`);
  assert.deepEqual(r.counts, {
    eligible: 3,
    duplicate: 1,
    outside_policy: 1,
    unknown_agent: 1,
    id_collision: 1,
    malformed: 1,
    oversize: 1,
  });
  assert.equal(r.records, 9);
  assert.ok(!JSON.stringify(r).includes('Order17'));
});

test('live validation rejects wrong source bindings, fresh unknown references, stale or future events', async () => {
  const ok = sample('not-present');
  const now = Date.parse(ok.timestamp);
  assert.throws(() => incoming(ok, now + 300001), /outside_time_window/);
  assert.throws(() => incoming(ok, now - 30001), /outside_time_window/);
  assert.equal(incoming(ok, now).data.scope, 'store-A17');
  assert.equal((await send(ok)).status, 422);
  assert.equal((await send({ ...ok, agent: { id: '999' } })).status, 422);
  assert.equal((await send({ ...ok, rule: { level: 15, id: '120104' } })).status, 422);
  assert.equal((await send({ ...ok, rule: { level: 4, id: '120101' } })).status, 422);
  assert.equal(
    (await send({ ...ok, data: { boundary: { ref: 'x', scope: 'store-B03' } } })).status,
    400,
  );
  assert.equal((await send({ ...ok, timestamp: '2020-01-01T00:00:00Z' })).status, 422);
  assert.equal((await call(c, 'control', 'observer', endpoint, ok)).status, 403);
  assert.equal((await call(c, 'control', 'detector', endpoint, ok)).status, 403);
  assert.equal((await call(c, 'control', 'wazuh', '/v1/alerts', incoming(ok, now))).status, 403);
  assert.equal((await call(c, 'control', 'detector', '/v1/alerts', incoming(ok, now))).status, 400);
  assert.deepEqual((await call(c, 'control', 'observer', '/v1/incidents')).data, []);
});
test('a fresh external alert restricts a registered operation once and drops unrelated fields', async () => {
  const t = client(c, 'store-A17', 'order', 500);
  await t.core();
  await t.core('other', 'order2');
  const a = sample('order');
  const first = await send(a);
  assert.equal(first.status, 202);
  assert.deepEqual((await send(a)).data, { id: (first.data as { id: string }).id, replayed: true });
  assert.equal((await send(sample('order2'))).status, 409);
  const x = await t.find((i) => i.state === 'waiting');
  assert.equal((await t.sensitive()).status, 423);
  assert.equal((await t.core('cash', 'next')).status, 200);
  assert.equal((await detail(c, x.id)).history[0].actor, 'wazuh');
  assert.doesNotMatch(JSON.stringify(await detail(c, x.id)), /UNRETAINED_PAYLOAD|full_log/);
});
test('an unavailable gateway cannot be mistaken for verified input', async () => {
  const before = await call(c, 'control', 'observer', '/v1/incidents');
  assert.equal(before.status, 200);
  await lab.stop('gateway');
  assert.equal((await send({ ...sample('order'), id: '101.2' })).status, 503);
  const incidents = await call(c, 'control', 'observer', '/v1/incidents');
  assert.equal(incidents.status, 200);
  assert.deepEqual(
    (incidents.data as { id: string }[]).map((x) => x.id),
    (before.data as { id: string }[]).map((x) => x.id),
  );
});
