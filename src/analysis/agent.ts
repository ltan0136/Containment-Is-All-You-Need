import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Scope } from '../contracts.ts';
import { type Observation, observation } from './features.ts';
import { trainPlanner } from './planner.ts';

export type Transport = (
  role: 'analyst' | 'proposer',
  path: string,
  body?: unknown,
) => Promise<{ status: number; data: unknown }>;
export type Decide = (
  sample: Observation,
) => Promise<'limit' | 'observe' | 'review' | 'idle' | 'abstain'>;

export function singleAgent(): Decide {
  const score = trainPlanner();
  const decision = z.enum(['limit', 'observe', 'review', 'idle']);
  return async (input) => decision.parse(score([input])[0].recommendation);
}

// Only the transport has credentials. Inference gets one validated numeric observation.
export async function step(scope: Scope, transport: Transport, decide: Decide) {
  const observedAt = Date.now();
  const res = await transport('analyst', `/v1/observations/${scope}`);
  if (res.status !== 200) throw Error('Observation unavailable');
  const input = observation.parse(res.data);
  const decision = await decide({ ...input });
  if (decision !== 'limit') return { decision, submitted: false };
  const command = { id: randomUUID(), scope, request: 'tighten', observedAt, observation: input };
  const r = await transport('proposer', '/v1/proposals', command);
  return { decision, submitted: true, id: command.id, status: r.status };
}
