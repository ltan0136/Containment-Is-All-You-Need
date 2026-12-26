import { RandomForestRegression } from 'ml-random-forest';
import { trainAnalyst, vector } from './classifier.ts';
import { type Episode, episodes } from './episodes.ts';
import type { Observation } from './features.ts';

export function utilization(s: Observation) {
  return Math.max(s.jobs / s.maxJobs, s.volume / s.maxVolume);
}

export function trainPlanner() {
  return fitPlanner(episodes('train'));
}

export function fitPlanner(train: Episode[]) {
  const analyst = trainAnalyst(train);
  const model = new RandomForestRegression({
    seed: 1129,
    nEstimators: 31,
    maxFeatures: 0.8,
    replacement: false,
    noOOB: true,
    useSampleBagging: true,
    treeOptions: { maxDepth: 7, minNumSamples: 5 },
  });
  // Learn gross next-window demand divided by the applicable limit, never absolute units across domains.
  model.train(
    train.map((e) => vector(e.observed)),
    train.map((e) => Math.max(e.nextJobs / e.observed.maxJobs, e.nextVolume / e.observed.maxVolume)),
  );
  return (observations: Observation[]) => {
    if (!observations.length) return [];
    const forecasts = model.predict(observations.map(vector));
    const scores = analyst(observations);
    return observations.map((s, i) => {
      const forecast = forecasts[i];
      if (!Number.isFinite(forecast) || forecast < 0) throw Error('Indeterminate forecast');
      const { risk, triage } = scores[i];
      const pressure = utilization(s);
      const recommendation =
        triage === 'review' && pressure >= 0.5 && forecast >= 0.9 ? 'limit' : triage;
      return {
        risk,
        triage,
        pressure,
        forecast,
        recommendation,
        coreAffected: false,
        budgetChange:
          recommendation === 'limit'
            ? {
                jobs: s.maxJobs - Math.ceil(s.maxJobs * 0.75),
                volume: s.maxVolume - Math.ceil(s.maxVolume * 0.75),
              }
            : { jobs: 0, volume: 0 },
      };
    });
  };
}
