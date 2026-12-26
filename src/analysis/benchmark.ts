import { THRESHOLD } from '../services/detector.ts';
import { episodes } from './episodes.ts';
import { impact } from './impact.ts';
import { trainPlanner, utilization } from './planner.ts';

export function confusion(labels: boolean[], flags: boolean[]) {
  if (labels.length !== flags.length) throw Error('Prediction count mismatch');
  let tp = 0,
    tn = 0,
    fp = 0,
    fn = 0;
  for (const [i, positive] of labels.entries()) {
    if (positive) {
      if (flags[i]) tp++;
      else fn++;
    } else if (flags[i]) fp++;
    else tn++;
  }
  return {
    tp,
    tn,
    fp,
    fn,
    falsePositiveRate: fp + tn ? fp / (fp + tn) : null,
    missRate: tp + fn ? fn / (tp + fn) : null,
  };
}

export function benchmark() {
  const score = trainPlanner();
  const results = [];
  for (const split of ['validation', 'test'] as const) {
    const data = episodes(split);
    const started = performance.now();
    const plans = score(data.map((row) => row.observed));
    const elapsedMs = Math.round(performance.now() - started);
    const rows = data.map(({ observed: s, group, risky, nextJobs, nextVolume }, i) => {
      const expected = Math.max(nextJobs / s.maxJobs, nextVolume / s.maxVolume);
      const plan = plans[i];
      return {
        group,
        risky,
        rule: s.peak >= THRESHOLD,
        model: plan.risk >= 0.8,
        limit: plan.recommendation === 'limit',
        forecastError: Math.abs(plan.forecast - expected),
        persistenceError: Math.abs(utilization(s) - expected),
      };
    });
    const summarize = (batch: typeof rows) => {
      const labels = batch.map((r) => r.risky);
      return {
        size: batch.length,
        rule: confusion(
          labels,
          batch.map((r) => r.rule),
        ),
        analyst: confusion(
          labels,
          batch.map((r) => r.model),
        ),
        proposals: confusion(
          labels,
          batch.map((r) => r.limit),
        ),
        forecastMAE: batch.reduce((a, b) => a + b.forecastError, 0) / batch.length,
        persistenceMAE: batch.reduce((a, b) => a + b.persistenceError, 0) / batch.length,
      };
    };
    results.push({
      split,
      elapsedMs,
      all: summarize(rows),
      impact: impact(
        data,
        rows.map((r) => r.limit),
      ),
      groups: Object.fromEntries(
        [...new Set(rows.map((r) => r.group))].map((g) => [
          g,
          summarize(rows.filter((r) => r.group === g)),
        ]),
      ),
    });
  }
  return results;
}
