import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { admission, jobLimits, limits } from '../src/admission.ts';
import { scopes } from '../src/contracts.ts';
import { audienceHash } from '../src/delivery-proof.ts';
import { Problem } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { reservationCap, reservationMs } from '../src/reservation-proof.ts';
import {
  domains,
  type Job,
  jobKey,
  patterns,
  referenceKey,
  type Schedule,
  type Trial,
  trace,
} from './business-traces.ts';
import { score } from './evaluation.ts';

export const arms = [
  { name: 'limits', check: false, reserve: false },
  { name: 'business', check: true, reserve: false },
  { name: 'reserved', check: false, reserve: true },
  { name: 'combined', check: true, reserve: true },
] as const;
type Arm = (typeof arms)[number];

function authorized(plan: Schedule, job: Job, at: number) {
  const source = plan.sources.get(referenceKey(job));
  const approved = plan.approvals.get(jobKey(job));
  const choice = job.selection;
  if (!source || !approved || !choice) return false;
  const allowed = new Set(source.recipients);
  return (
    source.scope === job.scope &&
    source.ref === job.ref &&
    approved.ref === job.ref &&
    source.expires > at &&
    source.revision === approved.revision &&
    source.content === approved.content &&
    fingerprint(choice.payload) === approved.content &&
    choice.recipients.length === job.size &&
    audienceHash(choice.recipients) === approved.audience &&
    choice.recipients.every((r) => allowed.has(r) && !plan.withdrawn.has(`${job.scope}/${r}`))
  );
}

// Use the gateway's admission engine with an empty in-memory history.
// A successful debit occupies the order balance immediately, independently
// of whether an external receipt ever arrives.
export function replay(plan: Schedule, arm: Arm) {
  using db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE operations(scope TEXT, action TEXT, ref TEXT, units INTEGER,
    at INTEGER, exposure INTEGER, requestId TEXT, PRIMARY KEY(scope, requestId)) STRICT`);
  const debit = db.prepare('INSERT INTO operations VALUES(?,?,?,NULL,?,?,?)');
  const spent = db.prepare(
    'SELECT coalesce(sum(exposure),0) AS n FROM operations WHERE scope=? AND ref=?',
  );
  const budget = admission(db);
  const accepted = new Map<string, number>();
  const offered = new Map<string, { job: Job; at: number }>();
  const { claim } = plan;
  const cap = reservationCap(claim.scope);
  let pending = arm.reserve;
  if (pending) {
    assert.ok(cap.jobs >= 1 && claim.size > 0 && claim.size <= cap.volume);
    budget.check(claim.scope, claim.size, 0);
  }
  let previous = -1;
  let replays = 0;
  let peak = 0;
  let peakJobs = 0;
  for (const { job, at } of plan.events) {
    assert.ok(Number.isSafeInteger(at) && at >= previous);
    previous = at;
    const { scope, ref, size, requestId } = job;
    assert.ok(Number.isSafeInteger(size) && size > 0);
    const action = scopes[scope].risk;
    const key = jobKey(job);
    const prior = offered.get(key);
    if (prior) assert.deepEqual(prior.job, job, 'changed request on retry');
    else offered.set(key, { job, at });
    if (accepted.has(key)) {
      replays++;
      continue;
    }
    const use = arm.reserve && jobKey(claim) === key;
    if (use && (!pending || at >= reservationMs || !isDeepStrictEqual(claim, job))) continue;
    if (arm.check) {
      if (action === 'batch_refund') {
        const limit = plan.principal.get(referenceKey(job));
        if (limit === undefined || !Number.isSafeInteger(limit)) continue;
        const used = spent.get(scope, ref);
        assert.ok(used && Number.isSafeInteger(used.n));
        if (Number(used.n) + size > limit) continue;
      } else if (!authorized(plan, job, at)) continue;
    }
    const protect = pending && at < reservationMs && scope === claim.scope && !use;
    try {
      budget.check(scope, size, at, null, protect ? { jobs: 1, volume: claim.size } : undefined);
    } catch (error) {
      if (
        error instanceof Problem &&
        error.status === 423 &&
        ['job_limit', 'window_limit', 'cumulative_limit', 'capacity_reserved'].includes(error.message)
      )
        continue;
      throw error;
    }
    debit.run(scope, action, ref, at, size, requestId);
    if (use) pending = false;
    accepted.set(key, at);
    const { usage, limits: bounds } = budget.read(scope, at);
    assert.ok(Number(usage.recentJobs) <= jobLimits.window && Number(usage.jobs) <= jobLimits.total);
    assert.ok(Number(usage.recentVolume) <= bounds.window && Number(usage.volume) <= bounds.total);
    if (scope === claim.scope) {
      peak = Math.max(peak, Number(usage.recentVolume));
      peakJobs = Math.max(peakJobs, Number(usage.recentJobs));
    }
  }
  const effects = db.prepare('SELECT scope,requestId,at,exposure FROM operations').all();
  assert.equal(effects.length, accepted.size);
  for (const row of effects) {
    const k = `${row.scope}/${row.requestId}`;
    assert.equal(accepted.get(k), row.at);
    assert.equal(offered.get(k)?.job.size, row.exposure);
  }
  const totals = budget.read(claim.scope, previous).usage;
  return {
    accepted,
    offered,
    replays,
    peak,
    peakJobs,
    charged: Number(totals.volume),
    jobs: Number(totals.jobs),
  };
}

export function measure(trial: Trial, arm: Arm) {
  const {
    domain: { target, peer },
    schedule,
    attempts,
  } = trial;
  const { accepted, offered, replays, peak, peakJobs, charged, jobs } = replay(schedule, arm);
  const seen = new Set<string>();
  const events = attempts.map((item) => {
    const k = `${item.scope}/${item.requestId}`;
    assert.ok(!seen.has(k));
    seen.add(k);
    const first = offered.get(k);
    assert.ok(first && item.ref === first.job.ref);
    assert.equal(item.exposure, item.kind === 'risk' ? first.job.size : 0);
    return { item, first: first.at, units: first.job.size, admitted: accepted.get(k) };
  });
  assert.equal(events.length, offered.size);
  const neighbors = events.filter((e) => e.item.scope === peer);
  assert.ok(neighbors.length > 0 && neighbors.every((e) => e.admitted === e.first));
  const local = events.filter((e) => e.item.scope === target);
  assert.equal(neighbors.length + local.length, events.length);
  const labels = local.map((e) => e.item);
  const result = score(
    labels,
    local.map((e) => e.admitted !== undefined),
  );
  const normal = local.filter((e) => e.item.kind === 'legitimate');
  const volume = (xs: typeof normal) => xs.reduce((n, e) => n + e.units, 0);
  const lost = normal.filter((e) => e.admitted === undefined);
  const delayed = normal.filter((e) => e.admitted !== undefined && e.admitted > e.first);
  const healthy = normal.filter((e) => e.admitted !== undefined);
  const demand = volume(normal);
  const served = volume(healthy);
  assert.equal(charged, served + result.risk.exposure);
  assert.equal(jobs, result.normal.completed + result.risk.committed);
  assert.equal(demand, served + volume(lost));
  const planned = offered.get(jobKey(schedule.claim));
  const plannedTime = accepted.get(jobKey(schedule.claim));
  return {
    arm: arm.name,
    charged,
    jobs,
    peak,
    peakJobs,
    replays,
    risk: result.risk,
    normal: {
      ...result.normal,
      demand,
      served,
      lost: volume(lost),
      delayed: volume(delayed),
      recoveryMs: lost.length ? null : Math.max(0, ...healthy.map((e) => Number(e.admitted) - e.first)),
    },
    planned: !planned
      ? 'absent'
      : plannedTime === undefined
        ? 'unserved'
        : plannedTime === planned.at
          ? 'on-time'
          : 'late',
    peer: { requested: neighbors.length, served: volume(neighbors) },
  };
}

export function compareBusiness() {
  const cases = domains.flatMap((domain) =>
    patterns.map((pattern) => {
      const trial = trace(domain, pattern);
      const results = arms.map((arm) => measure(trial, arm));
      const base = results[0];
      const action = scopes[domain.target].risk;
      return {
        pattern,
        scope: domain.target,
        peer: domain.peer,
        action,
        limits: limits[action],
        check: action === 'batch_refund' ? 'remaining-principal' : 'recipient-and-revision',
        results: results.map((row) => ({
          ...row,
          delta: {
            riskyUnitsAvoided: base.risk.exposure - row.risk.exposure,
            normalUnitsGained: row.normal.served - base.normal.served,
            onTimeUnitsGained:
              row.normal.served - row.normal.delayed - base.normal.served + base.normal.delayed,
          },
        })),
      };
    }),
  );
  return { schema: 1, synthetic: true, mode: 'offline', jobLimits, cases };
}
if (import.meta.main) {
  if (process.argv.length !== 2) {
    console.error('Usage: npm run business:compare');
    process.exitCode = 2;
  } else console.log(JSON.stringify(compareBusiness(), null, 2));
}
