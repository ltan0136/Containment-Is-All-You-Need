import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { jobLimits, limits } from './admission.ts';
import { type Scope, scope, scopes } from './contracts.ts';
import { pendingLimit } from './intake.ts';
import { reservationCap } from './reservation-proof.ts';

// These projections are observations only. Request bodies, identifiers, private
// evidence and caller-supplied labels never cross the continuity boundary.
const count = z.number().int().nonnegative();
const time = count.positive().max(8_640_000_000_000_000);
const entry = z.strictObject({
  scope,
  recentCore: count,
  lastCoreAt: time.nullable(),
  activeHolds: count,
  manual: z.boolean(),
  temporaryUntil: time.nullable(),
  usage: z.strictObject({ jobs: count, volume: count, recentJobs: count, recentVolume: count }),
  reserved: z.strictObject({ jobs: count, volume: count }),
});
export const gatewayStatus = z
  .strictObject({
    schema: z.literal(1),
    source: z.literal('gateway'),
    sampledAt: time,
    windowMs: z.literal(jobLimits.windowMs),
    entries: z.array(entry).length(scope.options.length),
  })
  .refine(({ entries, sampledAt, windowMs }) => {
    if (new Set(entries.map((x) => x.scope)).size !== scope.options.length) return false;
    return entries.every((row) => {
      const { usage: u, reserved: r, lastCoreAt: last, temporaryUntil: end } = row;
      const cap = limits[scopes[row.scope].risk];
      const reserve = reservationCap(row.scope);
      return (
        (last === null || last <= sampledAt) &&
        Boolean(row.recentCore) === (last !== null && last > sampledAt - windowMs) &&
        (end === null || (end > sampledAt && end - sampledAt <= windowMs)) &&
        u.recentJobs <= u.jobs &&
        u.recentVolume <= u.volume &&
        r.jobs <= reserve.jobs &&
        r.volume <= reserve.volume &&
        (r.jobs === 0) === (r.volume === 0) &&
        u.jobs + r.jobs <= jobLimits.total &&
        u.volume + r.volume <= cap.total
      );
    });
  });

// A synchronous sample in the gateway's single writer process. Never contact
// another service here. The existing observation_window index covers both reads.
export function gatewayReader(db: DatabaseSync, controls: (name: Scope, at: number) => object) {
  const recent = db.prepare(
    'SELECT count(*) AS n FROM operations WHERE scope=? AND action=? AND at>? AND at<=?',
  );
  const latest = db.prepare(
    'SELECT at FROM operations WHERE scope=? AND action=? ORDER BY at DESC LIMIT 1',
  );
  return (sampledAt: number) =>
    gatewayStatus.parse({
      schema: 1,
      source: 'gateway',
      sampledAt,
      windowMs: jobLimits.windowMs,
      entries: scope.options.map((name) => {
        const action = scopes[name].core;
        return {
          scope: name,
          recentCore: recent.get(name, action, sampledAt - jobLimits.windowMs, sampledAt)?.n,
          lastCoreAt: latest.get(name, action)?.at ?? null,
          ...controls(name, sampledAt),
        };
      }),
    });
}

// Read the oldest unresolved records only. A growing review queue must
// not force a scan of the outlet's entire receipt history.
export const queueIndex =
  "CREATE INDEX intake_age ON intake(state, received) WHERE state IN ('pending','review');";
const backlog = z
  .strictObject({ count: count.max(pendingLimit), more: z.boolean(), oldestAt: time.nullable() })
  .refine((x) => (x.count === 0) === (x.oldestAt === null) && (!x.more || x.count === pendingLimit));
export const outletStatus = z
  .strictObject({
    schema: z.literal(1),
    source: z.literal('outlet'),
    sampledAt: time,
    scope,
    pending: backlog,
    review: backlog,
  })
  .refine(
    (x) =>
      !x.pending.more &&
      [x.pending, x.review].every((q) => q.oldestAt === null || q.oldestAt <= x.sampledAt),
  );
export function outletReader(db: DatabaseSync, name: Scope) {
  const oldest = db.prepare(
    `SELECT received FROM intake WHERE state IN ('pending','review') AND state=? ORDER BY received LIMIT ?`,
  );
  function read(state: 'pending' | 'review') {
    const rows = oldest.all(state, pendingLimit + 1);
    return {
      count: Math.min(rows.length, pendingLimit),
      more: rows.length > pendingLimit,
      oldestAt: rows[0]?.received ?? null,
    };
  }
  return (sampledAt: number) =>
    outletStatus.parse({
      schema: 1,
      source: 'outlet',
      scope: name,
      sampledAt,
      pending: read('pending'),
      review: read('review'),
    });
}
