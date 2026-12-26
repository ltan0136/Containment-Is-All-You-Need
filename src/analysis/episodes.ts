import { MersenneTwister19937, Random } from 'random-js';
import { jobLimits, limits } from '../admission.ts';
import type { Observation } from './features.ts';

// Each case represents two observed windows and one unobserved demand window.
// The workload generator owns labels. Neither labels nor future values enter scoring.
export interface Episode {
  group: string;
  action: keyof typeof limits;
  observed: Observation;
  risky: boolean;
  nextJobs: number;
  nextVolume: number;
}
const families = [
  // name, label, jobs, prior fraction, core activity, repeated-reference maximum, future multiplier
  ['ordinary', false, [1, 12], [0.2, 1.4], [10, 90], [1, 2], [0.3, 1.5]],
  ['seasonal', false, [12, 58], [0.6, 1.4], [45, 180], [1, 3], [0.6, 1.3]],
  ['catchup', false, [12, 42], [0, 0.5], [4, 70], [1, 2], [0, 0.5]],
  ['repeated', true, [3, 24], [0, 0.7], [0, 80], [3, 15], [1.2, 4]],
  ['distributed', true, [20, 76], [0.4, 1.05], [0, 65], [1, 2], [1, 2.4]],
  ['rising', true, [10, 45], [0.05, 0.5], [0, 38], [1, 3], [1.4, 3.2]],
  ['maintenance', false, [18, 65], [0.2, 0.85], [2, 24], [1, 2], [0, 0.4]],
  ['slow', true, [4, 22], [0.6, 1.1], [12, 50], [1, 2], [1, 1.7]],
] as const;

export function episodes(split: 'train' | 'validation' | 'test', perFamily = 48): Episode[] {
  return seededEpisodes(
    { train: 4091, validation: 7121, test: 9209 }[split],
    perFamily,
    split === 'test' ? 'all' : 'original',
  );
}

// Separate streams for offline experiments. The published three splits retain their exact order.
export function seededEpisodes(
  seed: number,
  perFamily: number,
  coverage: 'original' | 'all',
): Episode[] {
  const rng = new Random(MersenneTwister19937.seed(seed));
  const out: Episode[] = [];
  // The published benchmark covers the original four action families only.
  const actions = ['export_members', 'batch_refund', 'broadcast', 'export_report'] as const;
  for (const [group, risky, range, prior, normal, peakRange, future] of families.slice(
    0,
    coverage === 'all' ? families.length : 6,
  )) {
    for (let i = 0; i < perFamily; i++) {
      const action = rng.pick(actions);
      const maxVolume = limits[action].window;
      const jobs = Math.min(maxVolume, rng.integer(range[0], range[1]));
      const peak = Math.min(jobs, rng.integer(peakRange[0], peakRange[1]));
      const refs = peak === 1 ? jobs : rng.integer(Math.ceil(jobs / peak), jobs - peak + 1);
      const previousJobs = Math.min(
        maxVolume,
        jobLimits.window,
        Math.round(jobs * rng.real(prior[0], prior[1])),
      );
      const rate = (rng.real(0.35, 2.4) * maxVolume) / jobLimits.window;
      const volume = Math.min(maxVolume, Math.max(jobs, Math.round(jobs * rate)));
      const previousVolume = Math.min(
        maxVolume,
        Math.max(previousJobs, Math.round(previousJobs * rate * rng.real(0.6, 1.4))),
      );
      const nextJobs = Math.round(jobs * rng.real(future[0], future[1]));
      const nextVolume = Math.max(nextJobs, Math.round(nextJobs * rate * rng.real(0.7, 1.5)));
      const observed = {
        jobs,
        volume,
        previousJobs,
        previousVolume,
        refs,
        peak,
        core: rng.integer(normal[0], normal[1]),
        maxJobs: jobLimits.window,
        maxVolume,
      };
      out.push({ group, action, risky, observed, nextJobs, nextVolume });
    }
  }
  return out;
}
