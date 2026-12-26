import { z } from 'zod';
import { exposureOf, jobLimits, limits } from './admission.ts';
import { type Config, id, operation, type Scope, scopes } from './contracts.ts';
import { principal } from './identity.ts';
import { approvedByBoth, type authorizations, type Reviewer } from './review.ts';

export const reservationMs = 120000;
export function reservationCap(name: Scope) {
  return {
    jobs: Math.floor(jobLimits.window / 4),
    volume: Math.floor(limits[scopes[name].risk].window / 4),
  };
}
export const plannedOperation = operation.refine((o) => o.action === scopes[o.scope].risk);
const count = z.number().int().nonnegative();
export const reservation = z
  .strictObject({
    id,
    principal,
    job: plannedOperation,
    units: count,
    volume: count.positive(),
    unit: z.string(),
    issued: count.positive(),
    expires: count.positive(),
    generation: count,
    holdCount: count,
  })
  .refine((r) => {
    const limit = limits[scopes[r.job.scope].risk];
    return (
      r.expires === r.issued + reservationMs &&
      r.volume === exposureOf(r.job, r.units) &&
      r.unit === limit.unit &&
      r.volume <= limit.single &&
      r.volume <= reservationCap(r.job.scope).volume
    );
  });
export type Reservation = z.infer<typeof reservation>;

export function reservationStatement(role: Reviewer, facts: Reservation) {
  return Buffer.from(JSON.stringify(['containment/reservation/v1', role, reservation.parse(facts)]));
}
export function authorizedReservation(
  c: Pick<Config, 'reviewKeys'>,
  facts: Reservation,
  signatures: z.infer<typeof authorizations>,
) {
  return approvedByBoth(c, signatures, (role) => reservationStatement(role, facts));
}
