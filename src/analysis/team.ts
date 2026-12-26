import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import type { Decide } from './agent.ts';
import { type Observation, observation } from './features.ts';

const risk = z.enum(['review', 'observe', 'limit', 'idle']);
const impact = z.enum(['support', 'veto']);
export type Ballot = Awaited<ReturnType<Decide>>;

export function combine(a: unknown, b: unknown): Ballot {
  const request = risk.safeParse(a);
  const reviewer = impact.safeParse(b);
  if (!request.success || !reviewer.success) return 'abstain';
  if (request.data !== 'limit') return request.data;
  return reviewer.data === 'support' ? 'limit' : 'abstain';
}

// Each worker has one outstanding request. Replies must match its sequence and batch size.
function specialist(role: 'risk' | 'impact') {
  const worker = new Worker(new URL('./specialist.ts', import.meta.url), {
    workerData: role,
    env: {},
    execArgv: [],
  });
  let alive = true;
  let seq = 0;
  let pending: { accept: (value: unknown) => void; reject: (error: Error) => void } | undefined;
  function fail() {
    alive = false;
    pending?.reject(Error('Unavailable specialist'));
  }
  worker.on('error', fail);
  worker.on('exit', fail);
  worker.on('message', (value) => pending?.accept(value));
  async function wait(ms: number, send?: () => void) {
    if (!alive || pending) throw Error('Specialist not available');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<unknown>((resolve, reject) => {
        pending = { accept: resolve, reject };
        timer = setTimeout(() => reject(Error('Specialist timed out')), ms);
        send?.();
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }
  const ready = wait(20000).then((x) => z.literal('ready').parse(x));
  async function ask(samples: Observation[], timeout: number) {
    const id = ++seq;
    const reply = await wait(timeout, () => worker.postMessage({ id, samples }));
    return z
      .strictObject({ id: z.literal(id), votes: z.array(z.string()).length(samples.length) })
      .parse(reply).votes;
  }
  const close = async () => {
    fail();
    await worker.terminate();
  };
  return { ready, ask, close };
}

export async function createTeam() {
  const planner = specialist('risk');
  const reviewer = specialist('impact');
  const close = async () => {
    await Promise.all([planner.close(), reviewer.close()]);
  };
  try {
    await Promise.all([planner.ready, reviewer.ready]);
  } catch (error) {
    await close();
    throw error;
  }
  async function batch(raw: Observation[], timeout = 2000): Promise<Ballot[]> {
    const samples = z.array(observation).max(512).parse(raw);
    if (!samples.length) return [];
    try {
      const [a, b] = await Promise.all([planner.ask(samples, timeout), reviewer.ask(samples, timeout)]);
      return a.map((choice, i) => combine(choice, b[i]));
    } catch {
      return samples.map(() => 'abstain');
    }
  }
  const decide: Decide = async (input) => (await batch([input]))[0];
  return { batch, decide, close };
}
