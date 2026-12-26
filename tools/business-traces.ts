import assert from 'node:assert/strict';
import { jobLimits, limits } from '../src/admission.ts';
import { type Scope, scopes } from '../src/contracts.ts';
import { audienceHash, type Selection, type Source, source, sourceMs } from '../src/delivery-proof.ts';
import { fingerprint } from '../src/identity.ts';
import type { Attempt } from './evaluation.ts';
import { handles } from './lab-delivery.ts';

export const domains = [
  { target: 'merchant-M21', peer: 'merchant-M42', size: 12500 },
  { target: 'account-U08', peer: 'account-U91', size: 50 },
  { target: 'desk-F06', peer: 'desk-F11', size: 2 },
] as const;
export const patterns = ['mixed', 'ordinary', 'absent', 'skewed'] as const;
type Pattern = (typeof patterns)[number];
type Domain = (typeof domains)[number];

export interface Job {
  scope: Scope;
  ref: string;
  requestId: string;
  size: number;
  selection?: Selection;
}
export const jobKey = (job: Job) => `${job.scope}/${job.requestId}`;
export const referenceKey = (job: Job) => `${job.scope}/${job.ref}`;
type Approval = { ref: string; revision: number; content: string; audience: string };
export interface Schedule {
  claim: Job;
  events: { at: number; job: Job }[];
  principal: Map<string, number>;
  sources: Map<string, Source>;
  approvals: Map<string, Approval>;
  withdrawn: Set<string>;
}

// A closed fixture. Labels are retained separately for scoring after replay.
// All arms see the same request IDs, times, authority snapshots and retries.
export function trace(domain: Domain, pattern: Pattern) {
  const { target, peer, size } = domain;
  const slots = limits[scopes[target].risk].window / size;
  assert.ok(Number.isInteger(slots));
  const attempts: Attempt[] = [];
  const events: Schedule['events'] = [];
  const principal: Schedule['principal'] = new Map();
  const sources: Schedule['sources'] = new Map();
  const approvals: Schedule['approvals'] = new Map();
  const withdrawn = new Set<string>();
  let index = 0;
  function create(scope: Domain['target'] | Domain['peer'], issue?: number): Job {
    const n = index++;
    const refund = scopes[scope].risk === 'batch_refund';
    const ref = refund && issue !== undefined ? 'split' : `anchor-${n}`;
    const job: Job = { scope, ref, requestId: `request-${n}`, size };
    if (refund) {
      // The first two parts exhaust a single order, even when one has
      // no final confirmation yet. Other orders have their own balances.
      principal.set(referenceKey(job), ref === 'split' ? size * 2 : size);
    } else {
      const payload = `SYNTH-item-${n}`;
      const recipients = handles(1000 * n + 1, size);
      const content = fingerprint(payload);
      const fault = issue === undefined ? undefined : issue % 4;
      sources.set(
        referenceKey(job),
        source.parse({ scope, ref, content, revision: 2, recipients, expires: sourceMs }),
      );
      approvals.set(jobKey(job), {
        ref,
        revision: fault === 1 ? 1 : 2,
        content,
        audience: audienceHash(recipients),
      });
      if (fault === 2) withdrawn.add(`${scope}/${recipients[0]}`);
      job.selection = {
        payload: fault === 3 ? `${payload}-changed` : payload,
        recipients: fault === 0 ? handles(1000 * n + 2, size) : recipients,
      };
    }
    return job;
  }
  const claim = create(target);
  const offer = (job: Job, at: number, risky = false) => {
    const { scope, ref, requestId } = job;
    attempts.push({
      scope,
      ref,
      requestId,
      kind: risky ? 'risk' : 'legitimate',
      exposure: risky ? size : 0,
    });
    events.push({ job, at });
  };
  const waves = pattern === 'skewed' ? 3 : 1;
  const pressure = pattern === 'skewed' || pattern === 'mixed';
  const retry: Job[] = [];
  const refund = scopes[target].risk === 'batch_refund';
  const validParts = refund ? 2 : 1;
  for (let w = 0; w < waves; w++) {
    const at = w * jobLimits.windowMs;
    const neighbor = create(peer);
    offer(neighbor, at);
    for (let i = 0; i < slots; i++) {
      const seq = w * slots + i;
      const risky = pressure && seq >= validParts;
      // One risky request in the second wave has completely valid business
      // facts. A check over these facts alone cannot distinguish its intent.
      const validFacts = w === 1 && i === 0;
      const issue = refund ? seq : seq - validParts;
      const job = create(target, pressure && !validFacts && (refund || risky) ? issue : undefined);
      offer(job, at, risky);
      if (i === 0) events.push({ job, at });
      if (i === slots - 1) retry.push(job);
    }
    retry.push(neighbor);
  }
  const last = (waves - 1) * jobLimits.windowMs;
  if (pattern !== 'absent') {
    offer(claim, last);
    retry.push(claim);
  }
  if (pressure) {
    const tail = create(target);
    offer(tail, last);
    retry.push(tail);
  }
  // One predeclared follow-up exactly at the next window edge, including
  // already admitted requests. No outcome determines which requests return.
  for (const job of retry) events.push({ job, at: last + jobLimits.windowMs });
  const schedule: Schedule = {
    claim: structuredClone(claim),
    events,
    principal,
    sources,
    approvals,
    withdrawn,
  };
  return { domain, pattern, schedule, attempts };
}
export type Trial = ReturnType<typeof trace>;
