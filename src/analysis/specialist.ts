import { parentPort, workerData } from 'node:worker_threads';
import { z } from 'zod';
import { observation } from './features.ts';
import { trainImpactReviewer } from './impact-reviewer.ts';
import { trainPlanner } from './planner.ts';

const port = parentPort;
if (!port) throw Error('Expected worker channel');
const role = z.enum(['risk', 'impact']).parse(workerData);
const model = role === 'risk' ? trainPlanner() : trainImpactReviewer();
const batch = z.strictObject({
  id: z.number().int().positive(),
  samples: z.array(observation).min(1).max(512),
});
port.on('message', (raw) => {
  const { id, samples } = batch.parse(raw);
  const votes = model(samples).map((v) => (typeof v === 'string' ? v : v.recommendation));
  port.postMessage({ id, votes });
});
port.postMessage('ready');
