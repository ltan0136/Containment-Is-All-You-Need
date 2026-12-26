import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { jobLimits, limits } from '../admission.ts';
import { type Scope, scopes } from '../contracts.ts';

const integer = z.number().int().min(0).max(1000000000);
export const observation = z
  .strictObject({
    jobs: integer,
    volume: integer,
    refs: integer,
    peak: integer,
    core: integer,
    previousJobs: integer,
    previousVolume: integer,
    maxJobs: integer.positive(),
    maxVolume: integer.positive(),
  })
  .refine(
    (s) =>
      s.peak <= s.jobs &&
      s.peak * s.refs >= s.jobs &&
      s.refs + s.peak <= s.jobs + 1 &&
      s.refs <= s.jobs &&
      (s.jobs === 0 ? s.refs === 0 && s.peak === 0 : s.refs > 0 && s.peak > 0),
  );
export type Observation = z.infer<typeof observation>;

export function observations(db: DatabaseSync) {
  const summary = db.prepare(`SELECT count(*) AS jobs,coalesce(sum(exposure),0) AS volume,
   count(DISTINCT ref) AS refs FROM operations WHERE scope=? AND action=? AND at>? AND at<=?`);
  const peak = db.prepare(`SELECT coalesce(max(n),0) AS n FROM
  (SELECT count(*) AS n FROM operations WHERE scope=? AND action=? AND at>? AND at<=? GROUP BY ref)`);
  const core = db.prepare(
    'SELECT count(*) AS n FROM operations WHERE scope=? AND action=? AND at>? AND at<=?',
  );
  return (name: Scope, now: number) => {
    const p = scopes[name];
    const boundary = now - jobLimits.windowMs;
    const last = summary.get(name, p.risk, boundary - jobLimits.windowMs, boundary);
    return observation.parse({
      ...summary.get(name, p.risk, boundary, now),
      peak: peak.get(name, p.risk, boundary, now)?.n,
      core: core.get(name, p.core, boundary, now)?.n,
      previousJobs: last?.jobs,
      previousVolume: last?.volume,
      maxJobs: jobLimits.window,
      maxVolume: limits[p.risk].window,
    });
  };
}
