import assert from 'node:assert/strict';
import { test } from 'node:test';
import { benchmark, confusion } from '../src/analysis/benchmark.ts';
import { type Episode, episodes } from '../src/analysis/episodes.ts';
import { impact } from '../src/analysis/impact.ts';
import { trainPlanner } from '../src/analysis/planner.ts';

test('forecasts are reproducible and bound the cost of a proposed change in native units', () => {
  const input = episodes('validation').map((x) => x.observed);
  const model = trainPlanner();
  const output = model(input);
  assert.deepEqual(output, trainPlanner()(input));
  assert.deepEqual(model([]), []);
  assert.ok(output.some((x) => x.recommendation === 'limit'));
  for (const [i, x] of output.entries()) {
    assert.ok(Number.isFinite(x.forecast) && x.forecast >= 0);
    assert.equal(x.coreAffected, false);
    assert.ok(x.budgetChange.jobs <= input[i].maxJobs / 4);
    assert.ok(x.budgetChange.volume <= input[i].maxVolume / 4);
    if (x.recommendation !== 'limit') assert.equal(x.budgetChange.volume + x.budgetChange.jobs, 0);
    else assert.ok(x.pressure >= 0.5 && x.risk >= 0.8 && x.forecast >= 0.9);
  }
});

test('counterfactual costs are incremental to fixed ceilings and distinguish legitimate effects', () => {
  const e: Episode = {
    action: 'export_members',
    group: 'test',
    risky: false,
    observed: {
      jobs: 60,
      volume: 120,
      previousJobs: 0,
      previousVolume: 0,
      maxJobs: 100,
      maxVolume: 200,
      peak: 1,
      refs: 60,
      core: 9,
    },
    nextJobs: 50,
    nextVolume: 100,
  };
  const rows = impact([e, { ...e, risky: true }, e], [true, true, false]).member_rows;
  assert.deepEqual(rows.legitimate, {
    offered: 100,
    baseServed: 80,
    withPlan: 55,
    withheldJobs: 25,
    withheldUnits: 50,
  });
  assert.equal(rows.risky.withheldUnits, 50);
  assert.throws(() => impact([e], []));
  assert.equal(
    impact([{ ...e, nextJobs: 0, nextVolume: 0 }], [true]).member_rows.legitimate.withheldJobs,
    0,
  );
});

test('report includes errors and abstentions even for unseen families and missing denominators', () => {
  assert.throws(() => confusion([], [true]));
  assert.equal(confusion([true], [true]).falsePositiveRate, null);
  assert.equal(confusion([false], [false]).missRate, null);
  const [validation, unseen] = benchmark();
  assert.equal(validation.all.size, 288);
  assert.equal(unseen.all.size, 384);
  assert.equal(unseen.groups.maintenance.size, 48);
  assert.equal(unseen.groups.slow.size, 48);
  assert.equal(unseen.all.analyst.tp + unseen.all.analyst.fn, 192);
  assert.equal(Object.keys(unseen.impact).length, 4);
  assert.ok(unseen.all.forecastMAE > 0 && unseen.all.persistenceMAE > 0);
});
