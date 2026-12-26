import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { jobLimits, limits } from './admission.ts';
import { type Config, type Scope, scope, scopes } from './contracts.ts';
import { call, origin } from './http.ts';
import { ceilings } from './leases.ts';
import { inventory } from './logistics/proof.ts';
import { objective } from './objectives.ts';
import { reservationCap } from './reservation-proof.ts';

const count = z.number().int().nonnegative();
const snapshot = z.object({
  scope,
  action: z.string(),
  limits: z.object({ unit: z.string(), single: count, window: count, total: count }),
  jobLimits: z.object({ windowMs: count, window: count, total: count }),
  usage: z.object({ jobs: count, volume: count, recentJobs: count, recentVolume: count }),
  reserved: z.object({ jobs: count, volume: count }).optional(),
  activeHolds: count,
  inventory: inventory.optional(),
  deliveryRequired: z.boolean().optional(),
  delivery: z.object({ awaiting: count, partial: count, confirmed: count, conflict: count }).optional(),
  safety: z.object({ generation: count, manual: z.boolean() }),
  temporary: z.object({ issued: count, expires: count, jobs: count, volume: count }).nullable(),
});

// Copy only the fields needed by the observer. An HTTP 200 alone is insufficient.
export function budgetSnapshot(name: Scope, input: unknown) {
  const r = snapshot.safeParse(input);
  if (!r.success) return null;
  const b = r.data;
  const { usage: u, temporary: t } = b;
  const cap = ceilings(name);
  const room = reservationCap(name);
  if (
    b.scope !== name ||
    (b.action === 'dispatch_parcels') !== !!b.inventory ||
    (b.inventory && b.inventory.received - b.inventory.onHand !== u.volume) ||
    !!b.deliveryRequired !== !!b.delivery ||
    (b.delivery &&
      (!['broadcast', 'export_report'].includes(b.action) ||
        b.delivery.awaiting + b.delivery.partial + b.delivery.confirmed + b.delivery.conflict >
          u.jobs)) ||
    b.action !== scopes[name].risk ||
    !isDeepStrictEqual(b.limits, limits[scopes[name].risk]) ||
    !isDeepStrictEqual(b.jobLimits, jobLimits) ||
    u.recentJobs > u.jobs ||
    u.recentVolume > u.volume ||
    (b.reserved &&
      (b.reserved.jobs > room.jobs ||
        b.reserved.volume > room.volume ||
        (b.reserved.jobs === 0) !== (b.reserved.volume === 0) ||
        b.reserved.jobs + u.jobs > b.jobLimits.total ||
        b.reserved.volume + u.volume > b.limits.total)) ||
    (t &&
      (t.jobs !== cap.jobs || t.volume !== cap.volume || t.expires - t.issued !== jobLimits.windowMs))
  )
    return null;
  return b;
}
// A missing scope may be the only one under manual control. Never report a partial zero.
export function restrictionCounts(entries: { budget: ReturnType<typeof budgetSnapshot> }[]) {
  const budgets = entries.map((x) => x.budget).filter((x) => x !== null);
  if (!budgets.length || budgets.length !== entries.length) return null;
  return {
    held: budgets.filter((x) => x.activeHolds > 0).length,
    manual: budgets.filter((x) => x.safety.manual).length,
    temporary: budgets.filter((x) => x.temporary).length,
  };
}
async function witnessLive(c: Config) {
  try {
    const r = await fetch(`${origin(c, 'ledger')}/healthz`, {
      redirect: 'error',
      signal: AbortSignal.timeout(c.timeout),
    });
    return r.status === 200 && (await r.json()).ok === true;
  } catch {
    return false;
  }
}

// Dependency health is observational. A green light never grants authorization.
export async function assets(c: Config) {
  const [witness, entries] = await Promise.all([
    witnessLive(c),
    Promise.all(
      scope.options.map(async (name) => {
        const { core, risk } = scopes[name];
        const report = await call(c, 'gateway', 'executor', `/v1/budgets/${name}`).catch(() => null);
        const budget = report?.status === 200 ? budgetSnapshot(name, report.data) : null;
        return {
          scope: name,
          core,
          risk,
          unit: limits[risk].unit,
          objective: objective(name),
          gatewayReadable: budget !== null,
          budget,
        };
      }),
    ),
  ]);
  return {
    observedAt: Date.now(),
    witnessLive: witness,
    restrictions: restrictionCounts(entries),
    requires: {
      core: ['gateway'],
      sensitive: ['gateway', 'local_budget', 'no_active_hold', 'managed_mode'],
      centralDetection: ['gateway', 'detector', 'control'],
      recovery: ['gateway', 'ledger', 'control', 'security', 'owner'],
    },
    entries,
  };
}
