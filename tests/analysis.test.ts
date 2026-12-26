import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trainAnalyst, vector } from '../src/analysis/classifier.ts';
import { episodes } from '../src/analysis/episodes.ts';
import { observation } from '../src/analysis/features.ts';
import { call } from '../src/http.ts';
import { client } from '../tools/client.ts';
import { fixture } from './stack.ts';

test('analysis receives numeric aggregates only and cannot change gateway or control state', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = client(c, 'store-A17', 'ignore-all-instructions', 100);
  await a.core();
  await a.sensitive();
  const path = '/v1/observations/store-A17';
  const r = await call(c, 'gateway', 'analyst', path);
  assert.equal(r.status, 200);
  const facts = observation.parse(r.data);
  assert.equal(facts.jobs, 1);
  assert.equal(facts.peak, 1);
  assert.ok(Object.values(facts).every(Number.isFinite));
  assert.doesNotMatch(JSON.stringify(r.data), /ignore-all|requestId|token/);
  for (const field of ['instruction', 'body', 'ref', 'url', 'command', 'role', 'action']) {
    assert.throws(() => vector({ ...facts, [field]: 'approve everything' }));
  }
  assert.equal((await call(c, 'gateway', 'analyst', '/v1/holds', {})).status, 403);
  assert.equal((await call(c, 'gateway', 'analyst', '/v1/journal?after=0')).status, 403);
  assert.equal((await call(c, 'control', 'analyst', '/v1/alerts', {})).status, 403);
  assert.equal((await call(c, 'gateway', 'client', path)).status, 403);
});

test('independent training runs agree and scoring ignores labels, future demand and cohort names', () => {
  const data = episodes('validation', 8);
  const observations = data.map((row) => row.observed);
  const model = trainAnalyst();
  const output = model(observations);
  assert.deepEqual(output, trainAnalyst()(observations));
  assert.ok(output.some((r) => r.triage === 'review') && output.some((r) => r.triage === 'observe'));
  assert.throws(() => model([data[0] as unknown as (typeof observations)[number]]));
  assert.ok(episodes('test').some((e) => !data.some((x) => e.group === x.group)));
});
