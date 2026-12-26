import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodes, seededEpisodes } from '../src/analysis/episodes.ts';
import { impact } from '../src/analysis/impact.ts';
import { trainPlanner } from '../src/analysis/planner.ts';
import { calibration, compareImpact, design, selectThreshold } from '../tools/calibration.ts';

test('calibration uses separate streams and leaves the published benchmark frozen', () => {
  const seeds = [4091, 7121, 9209, ...design.selection, ...design.evaluation];
  assert.equal(new Set(seeds).size, seeds.length);
  const original = episodes('train'),
    more = seededEpisodes(design.training, design.perFamily, 'all');
  assert.deepEqual(more.slice(0, original.length), original);
  assert.deepEqual(
    new Set(more.slice(original.length).map((x) => x.group)),
    new Set(['maintenance', 'slow']),
  );
  const planner = trainPlanner();
  const test = episodes('test');
  const votes = planner(test.map((r) => r.observed));
  const proposed = test.filter((_, i) => votes[i].recommendation === 'limit');
  assert.equal(proposed.filter((r) => r.risky).length, 36);
  assert.equal(proposed.filter((r) => !r.risky).length, 14);
});

test('selection cannot exchange every risky intervention for fewer false alarms', () => {
  const rows = episodes('validation', 3);
  const votes = trainPlanner()(rows.map((x) => x.observed));
  const empty = votes.map((v) => ({ ...v, recommendation: 'observe' }));
  assert.equal(selectThreshold(rows, empty, empty).selected, null);
  const limited = votes.map((v) => ({ ...v, risk: 1, recommendation: 'limit' }));
  assert.ok(selectThreshold(rows, limited, limited).reference.tp > 0);
  assert.equal(selectThreshold(rows, empty, limited).selected, null);
});

test('a gain in one unit cannot cover lost protection or new collateral damage in another', () => {
  const rows = episodes('test');
  const base = impact(
    rows,
    rows.map(() => false),
  );
  const plan = structuredClone(base);
  base.member_rows.risky.withheldUnits = 10;
  plan.member_rows.risky.withheldUnits = 8;
  plan.cents.risky.withheldUnits = 100_000;
  plan.external_copies.legitimate.withheldJobs = 1;
  const gates = compareImpact(base, plan);
  assert.equal(gates.member_rows.riskyVolume, false);
  assert.equal(gates.cents.riskyVolume, true);
  assert.equal(gates.external_copies.legitimateJobs, false);
  delete plan.recipients;
  assert.throws(() => compareImpact(base, plan));
});

test('paired test counts, coverage gates and per-seed results reconcile with no online mode', () => {
  const study = calibration();
  assert.equal(study.online, false);
  assert.equal(study.samples.evaluation, design.evaluation.length * design.perFamily * 8);
  const initial = study.baseline.eligible;
  const novel = study.samples.evaluation - study.samples.evaluationVectorsSeenEarlier;
  assert.equal(
    study.newVectorsOnly.tp +
      study.newVectorsOnly.fp +
      study.newVectorsOnly.fn +
      study.newVectorsOnly.tn,
    novel,
  );
  assert.equal(study.selection.thresholdOnly.selected, 0.8);
  assert.equal(study.selection.extended.selected, null);
  assert.deepEqual(
    [
      initial.tp,
      initial.fp,
      study.extended.candidate.eligible.tp,
      study.extended.candidate.eligible.fp,
    ],
    [127, 92, 29, 0],
  );
  assert.equal(study.extended.followUp, 'revise');
  assert.equal(study.extended.gates.perUnitFloors, false);
  assert.ok(study.extended.newVectorsOnly.tp < study.newVectorsOnly.tp);
  assert.ok(study.extended.newVectorsOnly.fp < study.newVectorsOnly.fp);
  for (const run of [study.thresholdOnly, study.extended]) {
    assert.deepEqual(
      run.bySeed.map((r) => r.seed),
      design.evaluation,
    );
    const { eligible: counts, proposals } = run.candidate;
    const { tp, fp, fn, tn } = run.newVectorsOnly;
    assert.equal(tp + fp + fn + tn, novel);
    for (const g of Object.values(run.candidate.groups)) {
      assert.ok(g.limits <= g.eligibleRows && g.limits <= g.proposals && g.proposals <= g.reviewFlags);
    }
    assert.equal(counts.tp + counts.fp + counts.tn + counts.fn, study.samples.evaluation);
    assert.ok(counts.tp <= proposals.tp && counts.fp <= proposals.fp);
    assert.equal(counts.tp, initial.tp - run.paired.lostRisk + run.paired.gainedRisk);
    assert.equal(counts.fp, initial.fp - run.paired.avoidedFalse + run.paired.newFalse);
    assert.equal(
      counts.tp,
      run.bySeed.reduce((n, x) => n + x.candidate.tp, 0),
    );
    assert.equal(
      counts.fp,
      run.bySeed.reduce((n, x) => n + x.candidate.fp, 0),
    );
    assert.equal(run.followUp === 'independent-replay', Object.values(run.gates).every(Boolean));
  }
});
