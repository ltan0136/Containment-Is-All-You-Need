import { RandomForestClassifier } from 'ml-random-forest';
import { limits } from '../admission.ts';
import { vector } from './classifier.ts';
import { episodes } from './episodes.ts';
import type { Observation } from './features.ts';
import { impact } from './impact.ts';

// Separate objective: would a narrower cap prevent any risky work above fixed controls?
export function trainImpactReviewer() {
  const train = episodes('train');
  const model = new RandomForestClassifier({
    seed: 2897,
    nEstimators: 31,
    maxFeatures: 0.8,
    replacement: false,
    noOOB: true,
    useSampleBagging: true,
    treeOptions: { maxDepth: 7, minNumSamples: 5 },
  });
  const labels = train.map((x) =>
    Number(impact([x], [true])[limits[x.action].unit].risky.withheldJobs > 0),
  );
  model.train(
    train.map((x) => vector(x.observed)),
    labels,
  );
  return (input: Observation[]) => {
    if (!input.length) return [];
    return model.predictProbability(input.map(vector), 1).map((score) => {
      if (!Number.isFinite(score) || score < 0 || score > 1) throw Error('Invalid impact score');
      return score >= 0.5 ? 'support' : 'veto';
    });
  };
}
