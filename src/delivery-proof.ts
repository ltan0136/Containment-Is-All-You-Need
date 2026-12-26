import { verify } from 'node:crypto';
import { z } from 'zod';
import { limits } from './admission.ts';
import { type Config, key, scopes } from './contracts.ts';
import { fingerprint, principal } from './identity.ts';
import { type authorizations, plannedOperation } from './reservation-proof.ts';
import { type Reviewer, reviewers, signature } from './review.ts';

export const deliveryScope = z.enum(['desk-F06', 'desk-F11', 'account-U08', 'account-U91']);
export type DeliveryScope = z.infer<typeof deliveryScope>;
// Only opaque synthetic handles and short fixture labels cross this boundary.
export const handle = z.string().regex(/^r-[a-f0-9]{32}$/);
export const audience = z
  .array(handle)
  .max(limits.broadcast.single)
  .refine((a) => a.every((v, i) => i === 0 || a[i - 1] < v), 'Use distinct, sorted handles');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const positive = z.number().int().positive();
const count = z.number().int().nonnegative();
export const selection = z.strictObject({
  payload: z.string().regex(/^SYNTH-[A-Za-z0-9_-]{1,240}$/),
  recipients: audience.refine((a) => a.length > 0),
});
export type Selection = z.infer<typeof selection>;
export const source = z.strictObject({
  scope: deliveryScope,
  ref: key,
  revision: positive,
  content: digest,
  recipients: audience,
  expires: positive,
});
export type Source = z.infer<typeof source>;
export const withdrawal = z.strictObject({ scope: deliveryScope, recipient: handle });
export type Withdrawal = z.infer<typeof withdrawal>;
export type Directive = Source | Withdrawal;
export const sourceUpdate = z.strictObject({ source, signature });
export const optOut = z.strictObject({ withdrawal, signature });
export function directoryStatement(d: Directive) {
  return Buffer.from(
    JSON.stringify(
      'ref' in d
        ? ['containment/source/v1', source.parse(d)]
        : ['containment/withdrawal/v1', withdrawal.parse(d)],
    ),
  );
}
export function ownerSigned(c: Pick<Config, 'reviewKeys'>, d: Directive, sig: string) {
  return verify(null, directoryStatement(d), c.reviewKeys.owner, Buffer.from(sig, 'base64url'));
}

export const intentMs = 60_000;
export const sourceMs = 600_000;
export const deliveryJob = plannedOperation.safeExtend({ scope: deliveryScope });
export const preparation = z.strictObject({ job: deliveryJob, selection });
export const intent = z
  .strictObject({
    job: deliveryJob,
    principal,
    units: positive,
    revision: positive,
    content: digest,
    audience: digest,
    size: positive,
    issued: positive,
    expires: positive,
    holdCount: count,
    generation: count,
  })
  .refine((x) => {
    const risk = scopes[x.job.scope].risk;
    return (
      x.expires > x.issued &&
      x.expires <= x.issued + intentMs &&
      x.size <= x.units &&
      x.size <= limits[risk].single &&
      (risk !== 'export_report' || x.job.quantity === x.size)
    );
  });
export type Delivery = z.infer<typeof intent>;
export function audienceHash(recipients: string[]) {
  return fingerprint(JSON.stringify(audience.parse(recipients)));
}
export function deliveryStatement(role: Reviewer, d: Delivery) {
  return Buffer.from(JSON.stringify(['containment/delivery/v1', role, intent.parse(d)]));
}
export function approvedDelivery(
  c: Pick<Config, 'reviewKeys'>,
  d: Delivery,
  signatures: z.infer<typeof authorizations>,
) {
  return reviewers.every((role) =>
    verify(
      null,
      deliveryStatement(role, d),
      c.reviewKeys[role],
      Buffer.from(signatures[role], 'base64url'),
    ),
  );
}
