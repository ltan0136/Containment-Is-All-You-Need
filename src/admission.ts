import type { DatabaseSync } from 'node:sqlite';
import type { Operation, Scope } from './contracts.ts';
import { scopes } from './contracts.ts';
import { Problem } from './http.ts';

// Deployment-owned ceilings. No operation, signal or release command can set these.
export const limits = {
  export_members: { unit: 'member_rows', single: 50, window: 200, total: 400 },
  batch_refund: { unit: 'cents', single: 50000, window: 100000, total: 200000 },
  broadcast: { unit: 'recipients', single: 100, window: 500, total: 1000 },
  dispatch_parcels: { unit: 'parcels', single: 20, window: 60, total: 180 },
  export_report: { unit: 'external_copies', single: 5, window: 10, total: 20 },
} as const;
export const jobLimits = { windowMs: 15000, window: 100, total: 200 } as const;

export const admissionUpgrade = `
ALTER TABLE operations ADD COLUMN quantity INTEGER;
ALTER TABLE operations ADD COLUMN exposure INTEGER;
UPDATE operations AS job SET exposure=CASE
  WHEN action IN ('batch_refund','broadcast') THEN
    (SELECT units FROM operations AS base WHERE base.scope=job.scope AND base.ref=job.ref AND base.units IS NOT NULL)
  ELSE 1 END
WHERE units IS NULL;
CREATE INDEX sensitive_usage ON operations(scope,action,at,exposure) WHERE units IS NULL;
CREATE TABLE trials(id TEXT NOT NULL REFERENCES holds(id),ref TEXT NOT NULL, PRIMARY KEY(id,ref)) STRICT;
`;

export function exposureOf(o: Operation, anchorUnits: number) {
  const risk = scopes[o.scope].risk;
  return risk === 'batch_refund' || risk === 'broadcast' ? anchorUnits : (o.quantity ?? 1);
}

export function admission(db: DatabaseSync) {
  const usage = db.prepare(`SELECT count(*) AS jobs,coalesce(sum(exposure),0) AS volume,
  count(*) FILTER (WHERE at>?) AS recentJobs,
  coalesce(sum(exposure) FILTER (WHERE at>?),0) AS recentVolume
  FROM operations WHERE scope=? AND action=? AND units IS NULL`);
  function read(scope: Scope, now: number) {
    const since = now - jobLimits.windowMs;
    const action = scopes[scope].risk;
    const totals = usage.get(since, since, scope, action);
    if (!totals) throw Error('Missing budget totals');
    return {
      scope,
      action,
      limits: limits[action],
      jobLimits,
      usage: totals,
    };
  }
  function check(
    scope: Scope,
    quantity: number,
    now: number,
    temporary?: { jobs: number; volume: number } | null,
    reserved?: { jobs: number; volume: number },
  ) {
    const ceiling = limits[scopes[scope].risk];
    if (quantity > ceiling.single) throw new Problem(423, 'job_limit');
    const u = read(scope, now).usage;
    if (Number(u.jobs) >= jobLimits.total || Number(u.volume) + quantity > ceiling.total)
      throw new Problem(423, 'cumulative_limit');
    if (Number(u.recentJobs) >= jobLimits.window || Number(u.recentVolume) + quantity > ceiling.window)
      throw new Problem(423, 'window_limit');
    if (
      temporary &&
      (Number(u.recentJobs) >= temporary.jobs || Number(u.recentVolume) + quantity > temporary.volume)
    )
      throw new Problem(423, 'temporary_limit');
    if (
      reserved &&
      (Number(u.jobs) + reserved.jobs + 1 > jobLimits.total ||
        Number(u.volume) + reserved.volume + quantity > ceiling.total ||
        Number(u.recentJobs) + reserved.jobs + 1 > (temporary?.jobs ?? jobLimits.window) ||
        Number(u.recentVolume) + reserved.volume + quantity > (temporary?.volume ?? ceiling.window))
    )
      throw new Problem(423, 'capacity_reserved');
  }
  return { read, check };
}
