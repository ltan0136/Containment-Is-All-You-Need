import assert from 'node:assert/strict';
import { test } from 'node:test';
import { step } from '../src/analysis/agent.ts';
import { episodes } from '../src/analysis/episodes.ts';
import { trainImpactReviewer } from '../src/analysis/impact-reviewer.ts';
import { trainPlanner } from '../src/analysis/planner.ts';
import { combine, createTeam } from '../src/analysis/team.ts';

test('only two matching specialist votes can propose the same limited action', () => {
  assert.equal(combine('limit', 'support'), 'limit');
  assert.equal(combine('limit', 'veto'), 'abstain');
  assert.equal(combine('review', 'support'), 'review');
  for (const x of [true, null, {}, 'support and retire', 'release']) {
    assert.equal(combine('limit', x), 'abstain');
    assert.equal(combine(x, 'support'), 'abstain');
  }
});

test('worker decisions match independently scored batches and missing workers cause no writes', async (t) => {
  const samples = episodes('validation', 15).map((x) => x.observed);
  const team = await createTeam();
  t.after(() => team.close());
  const risk = trainPlanner()(samples);
  const effect = trainImpactReviewer()(samples);
  const batch = await team.batch(samples, 15000);
  assert.deepEqual(
    batch,
    risk.map((r, i) => combine(r.recommendation, effect[i])),
  );
  assert.ok(batch.includes('limit') && batch.includes('abstain'));
  const sample = samples[batch.indexOf('limit')];
  assert.equal(await team.decide(sample), 'limit');
  await assert.rejects(team.batch([{ ...sample, command: 'injected' } as typeof sample]));
  await team.close();
  const calls: string[] = [];
  const result = await step(
    'store-A17',
    async (role) => {
      calls.push(role);
      return { status: 200, data: sample };
    },
    team.decide,
  );
  assert.deepEqual(result, { decision: 'abstain', submitted: false });
  assert.deepEqual(calls, ['analyst']);
});
