import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { confusion } from '../src/analysis/benchmark.ts';
import { vector } from '../src/analysis/classifier.ts';
import { type Episode, episodes, seededEpisodes } from '../src/analysis/episodes.ts';
import { impact } from '../src/analysis/impact.ts';
import { fitPlanner, trainPlanner } from '../src/analysis/planner.ts';
import { eligible } from '../src/leases.ts';

// Deliberately offline. No credentials, service calls, dynamic datasets or model export.
export const design = {
  training: 4091,
  selection: [13007, 14243, 15401, 16633],
  evaluation: [20411, 21613, 22901, 24181, 25219, 26561, 27809, 29101],
  perFamily: 48,
  thresholds: [0.8, 0.85, 0.9, 0.95, 1],
  retainPercent: 90,
} as const;
type Score = ReturnType<typeof trainPlanner>;
type Votes = ReturnType<Score>;

function score(rows: Episode[], model: Score) {
  const votes = model(rows.map((e) => e.observed));
  assert.equal(votes.length, rows.length);
  return votes;
}

function flags(rows: Episode[], votes: Votes, threshold: number) {
  const proposed = votes.map((x) => x.recommendation === 'limit' && x.risk >= threshold);
  const admissible = proposed.map((yes, i) => yes && eligible(rows[i].observed));
  return { proposed, admissible };
}
const keeps = (after: number, before: number) => 100 * after >= design.retainPercent * before;

export function selectThreshold(rows: Episode[], votes: Votes, reference: Votes) {
  const truth = rows.map((r) => r.risky);
  const base = confusion(truth, flags(rows, reference, design.thresholds[0]).admissible);
  const candidates = design.thresholds.map((threshold) => {
    const { tp, fp } = confusion(truth, flags(rows, votes, threshold).admissible);
    return { threshold, tp, fp, feasible: base.tp > 0 && keeps(tp, base.tp) && fp <= base.fp };
  });
  const feasible = candidates
    .filter((x) => x.feasible)
    .sort((a, b) => a.fp - b.fp || b.tp - a.tp || b.threshold - a.threshold);
  // Report the frozen threshold as a diagnostic when the selection constraint fails.
  return {
    reference: { tp: base.tp, fp: base.fp },
    candidates,
    selected: feasible[0]?.threshold ?? null,
  };
}

function metrics(rows: Episode[], votes: Votes, threshold: number) {
  const { proposed, admissible } = flags(rows, votes, threshold);
  const labels = rows.map((r) => r.risky);
  const groups = Object.fromEntries(
    [...new Set(rows.map((r) => r.group))].map((group) => {
      const idx = rows.flatMap((r, i) => (r.group === group ? [i] : []));
      const reviewFlags = idx.filter((i) => votes[i].triage === 'review').length;
      const eligibleRows = idx.filter((i) => eligible(rows[i].observed)).length;
      const proposals = idx.filter((i) => proposed[i]).length;
      const limits = idx.filter((i) => admissible[i]).length;
      return [group, { size: idx.length, reviewFlags, eligibleRows, proposals, limits }];
    }),
  );
  return {
    threshold,
    reviewFlags: confusion(
      labels,
      votes.map((v) => v.triage === 'review'),
    ),
    proposals: confusion(labels, proposed),
    eligible: confusion(labels, admissible),
    groups,
    impact: impact(rows, admissible),
  };
}

export function compareImpact(before: ReturnType<typeof impact>, after: ReturnType<typeof impact>) {
  assert.deepEqual(Object.keys(before).sort(), Object.keys(after).sort());
  return Object.fromEntries(
    Object.entries(before).map(([unit, base]) => {
      const next = after[unit];
      return [
        unit,
        {
          legitimateJobs: next.legitimate.withheldJobs <= base.legitimate.withheldJobs,
          legitimateVolume: next.legitimate.withheldUnits <= base.legitimate.withheldUnits,
          riskyJobs: keeps(next.risky.withheldJobs, base.risky.withheldJobs),
          riskyVolume: keeps(next.risky.withheldUnits, base.risky.withheldUnits),
        },
      ];
    }),
  );
}

function changes(rows: Episode[], before: boolean[], after: boolean[]) {
  const out = { avoidedFalse: 0, newFalse: 0, lostRisk: 0, gainedRisk: 0 };
  for (const [i, r] of rows.entries()) {
    if (before[i] === after[i]) continue;
    if (r.risky) out[before[i] ? 'lostRisk' : 'gainedRisk']++;
    else out[before[i] ? 'avoidedFalse' : 'newFalse']++;
  }
  return out;
}

export function calibration() {
  const original = episodes('train');
  const extended = seededEpisodes(design.training, design.perFamily, 'all');
  assert.deepEqual(extended.slice(0, original.length), original);
  const base = trainPlanner();
  const broader = fitPlanner(extended);
  const draw = (seed: number) => seededEpisodes(seed, design.perFamily, 'all');
  const rows = design.selection.flatMap(draw);
  const frozen = score(rows, base);
  const selection = {
    thresholdOnly: selectThreshold(rows, frozen, frozen),
    extended: selectThreshold(rows, score(rows, broader), frozen),
  };
  // Selection is over before any evaluation stream is sampled.
  const batches = design.evaluation.map((seed) => ({ seed, rows: draw(seed) }));
  const test = batches.flatMap((b) => b.rows);
  // Equal input vectors are possible even with disjoint random streams. Count them
  // without looking at labels or dropping difficult cases from the headline replay.
  const fingerprint = (row: Episode) => JSON.stringify(vector(row.observed));
  const prior = new Set([...extended, ...rows].map(fingerprint));
  const unseen = test.map((r) => !prior.has(fingerprint(r)));
  const subset = (flags: boolean[]) => flags.filter((_, i) => unseen[i]);
  const subsetLabels = subset(test.map((r) => r.risky));
  const repeats = test.length - subsetLabels.length;
  const reference = score(test, base);
  const standard = design.thresholds[0];
  const before = metrics(test, reference, standard);
  const initial = flags(test, reference, standard).admissible;
  function assess(votes: Votes, selected: number | null) {
    const threshold = selected ?? standard;
    const candidate = metrics(test, votes, threshold);
    const next = flags(test, votes, threshold).admissible;
    const byUnit = compareImpact(before.impact, candidate.impact);
    let offset = 0;
    const bySeed = batches.map(({ seed, rows: batch }) => {
      const start = offset;
      offset += batch.length;
      const previous = initial.slice(start, offset),
        current = next.slice(start, offset);
      const labels = batch.map((r) => r.risky);
      return {
        seed,
        baseline: confusion(labels, previous),
        candidate: confusion(labels, current),
        paired: changes(batch, previous, current),
      };
    });
    const gates = {
      feasibleOnSelection: selected !== null,
      fewerFalseLimits: candidate.eligible.fp < before.eligible.fp,
      overallCoverage: before.eligible.tp > 0 && keeps(candidate.eligible.tp, before.eligible.tp),
      consistentFalseLimits: bySeed.every((r) => r.candidate.fp <= r.baseline.fp),
      perUnitFloors: Object.values(byUnit).every((checks) => Object.values(checks).every(Boolean)),
    };
    return {
      candidate,
      paired: changes(test, initial, next),
      newVectorsOnly: confusion(subsetLabels, subset(next)),
      bySeed,
      byUnit,
      gates,
      followUp: Object.values(gates).every(Boolean) ? 'independent-replay' : 'revise',
    };
  }
  return {
    schema: 1,
    synthetic: true,
    online: false,
    design,
    samples: {
      baseline: original.length,
      extended: extended.length,
      selection: rows.length,
      evaluation: test.length,
      evaluationVectorsSeenEarlier: repeats,
    },
    selection,
    newVectorsOnly: confusion(subsetLabels, subset(initial)),
    baseline: before,
    thresholdOnly: assess(reference, selection.thresholdOnly.selected),
    extended: assess(score(test, broader), selection.extended.selected),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 2) throw Error('Expected npm run calibration');
  console.log(JSON.stringify(calibration(), null, 2));
}
