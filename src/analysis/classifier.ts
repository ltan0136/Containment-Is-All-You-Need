import { RandomForestClassifier } from 'ml-random-forest';
import { episodes } from './episodes.ts';
import { type Observation, observation } from './features.ts';

export function vector(raw: Observation) {
  const x = observation.parse(raw);
  return [
    x.jobs / x.maxJobs,
    x.volume / x.maxVolume,
    x.refs / Math.max(1, x.jobs),
    x.peak,
    x.core / x.maxJobs,
    x.previousJobs / x.maxJobs,
    x.previousVolume / x.maxVolume,
    (x.jobs - x.previousJobs) / x.maxJobs,
    x.jobs / Math.max(1, x.core),
  ];
}

export function trainAnalyst() {
  const rows = episodes('train');
  const estimator = new RandomForestClassifier({
    seed: 4431,
    nEstimators: 31,
    maxFeatures: 0.8,
    replacement: false,
    noOOB: true,
    useSampleBagging: true,
    treeOptions: { maxDepth: 7, minNumSamples: 5 },
  });
  estimator.train(
    rows.map((x) => vector(x.observed)),
    rows.map((x) => Number(x.risky)),
  );
  return (input: Observation[]) => {
    if (!input.length) return [];
    const scores = estimator.predictProbability(input.map(vector), 1);
    return scores.map((risk, i) => {
      if (!Number.isFinite(risk) || risk < 0 || risk > 1) throw Error('Indeterminate model output');
      return { risk, triage: input[i].jobs === 0 ? 'idle' : risk >= 0.8 ? 'review' : 'observe' };
    });
  };
}
