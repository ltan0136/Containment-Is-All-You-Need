import { verify } from 'node:crypto';
import { z } from 'zod';
import { limits } from '../admission.ts';
import { type Config, depot, id, key } from '../contracts.ts';
import { fingerprint, principal } from '../identity.ts';
import { plannedOperation } from '../reservation-proof.ts';
import { approvedByBoth, type authorizations, type Reviewer, signature } from '../review.ts';

const positive = z.number().int().positive();
const count = z.number().int().nonnegative();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const quantity = positive.max(limits.dispatch_parcels.single);
export const shippingJob = plannedOperation.safeExtend({
  scope: depot,
  action: z.literal('dispatch_parcels'),
  quantity,
});
export const manifest = z.strictObject({
  scope: depot,
  ref: key,
  carrier: z.enum(['express-a', 'express-b']),
  destination: z.string().regex(/^zone-[0-9]{3}$/),
  labels: z
    .array(z.string().regex(/^PKG-[A-Z0-9]{6,24}$/))
    .min(1)
    .max(limits.dispatch_parcels.single)
    .refine((xs) => xs.every((s, i) => !i || xs[i - 1] < s), 'Expected unique sorted labels'),
});
export type Manifest = z.infer<typeof manifest>;
export function packingList(input: Manifest) {
  return fingerprint(JSON.stringify(manifest.parse(input)));
}

export const order = z
  .strictObject({ job: shippingJob, manifest })
  .refine(
    ({ job, manifest: m }) =>
      job.ref === m.ref && job.scope === m.scope && job.quantity === m.labels.length,
  );
export type Order = z.infer<typeof order>;
export const shippingMs = 60_000;
export const shipment = z
  .strictObject({
    job: shippingJob,
    principal,
    units: positive.max(1000),
    onHand: positive,
    manifestHash: digest,
    issued: positive,
    expires: positive,
    holdCount: count,
    generation: count,
  })
  .refine(
    (x) => x.expires === x.issued + shippingMs && x.onHand <= x.units && x.job.quantity <= x.onHand,
  );
export type Shipment = z.infer<typeof shipment>;
export function shipmentStatement(role: Reviewer, input: Shipment) {
  return Buffer.from(JSON.stringify(['containment/shipment/v1', role, shipment.parse(input)]));
}
export function approvedShipment(
  c: Pick<Config, 'reviewKeys'>,
  facts: Shipment,
  signatures: z.infer<typeof authorizations>,
) {
  return approvedByBoth(c, signatures, (role) => shipmentStatement(role, facts));
}

export const stage = z.enum(['pickup', 'delivery']);
export const scan = z.strictObject({ tracking: id, stage, manifest });
export type Scan = z.infer<typeof scan>;
export const observed = z.strictObject({ tracking: id, stage, manifestHash: digest });
export type Observed = z.infer<typeof observed>;
export const custody = z.strictObject({ observed, signature });
export type Custody = z.infer<typeof custody>;
export function custodyStatement(input: Observed) {
  return Buffer.from(JSON.stringify(['containment/parcel-scan/v1', observed.parse(input)]));
}
export function verifiedCustody(c: Pick<Config, 'witnessKey'>, input: Custody) {
  return verify(
    null,
    custodyStatement(input.observed),
    c.witnessKey,
    Buffer.from(input.signature, 'base64url'),
  );
}
export const parcelStatus = z.enum(['staged', 'transit', 'delivered', 'disputed']);
export type ParcelStatus = z.infer<typeof parcelStatus>;
export const inventory = z
  .strictObject({
    received: count,
    onHand: count,
    staged: count,
    transit: count,
    delivered: count,
    disputed: count,
  })
  .refine((x) => x.received === x.onHand + x.staged + x.transit + x.delivered + x.disputed);
