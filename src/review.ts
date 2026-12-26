import { verify } from 'node:crypto';
import { z } from 'zod';
import { limits } from './admission.ts';
import { type Config, id, key, scope, scopes, ticket } from './contracts.ts';

export const reviewers = ['security', 'owner'] as const;
export type Reviewer = (typeof reviewers)[number];
export const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
export const authorizations = z.strictObject({ owner: signature, security: signature });
// Each caller supplies a purpose-specific canonical statement for each role.
export function approvedByBoth(
  c: Pick<Config, 'reviewKeys'>,
  signatures: z.infer<typeof authorizations>,
  message: (role: Reviewer) => Buffer,
) {
  return reviewers.every((role) =>
    verify(null, message(role), c.reviewKeys[role], Buffer.from(signatures[role], 'base64url')),
  );
}
export const review = z
  .strictObject({
    id,
    scope,
    ref: key,
    action: z.string(),
    revision: z.number().int().positive(),
    generation: z.number().int().nonnegative().optional(),
    purpose: z.literal('resume').optional(),
    activeHolds: z.number().int().nonnegative().optional(),
    deadline: z.number().int().positive(),
    units: z.number().int().nonnegative(),
    ticket: ticket.nullable(),
    signals: z.number().int().positive(),
    jobs: z.number().int().nonnegative(),
    exposure: z.number().int().nonnegative(),
    unit: z.string(),
  })
  .refine((x) => x.action === scopes[x.scope].risk && x.unit === limits[scopes[x.scope].risk].unit);
export type Review = z.infer<typeof review>;
export const signedReview = z.strictObject({
  review,
  signatures: z.strictObject({ security: signature, owner: signature }),
});
export function statement(role: Reviewer, value: Review) {
  // Strict schema fixes order across persistence and JSON transports.
  return Buffer.from(JSON.stringify(['containment/review/v1', role, review.parse(value)]));
}
export function validVote(c: Config, role: Reviewer, value: Review, sig: string) {
  return (
    signature.safeParse(sig).success &&
    verify(null, statement(role, value), c.reviewKeys[role], Buffer.from(sig, 'base64url'))
  );
}
