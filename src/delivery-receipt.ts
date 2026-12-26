import { verify } from 'node:crypto';
import { z } from 'zod';
import { type Config, key } from './contracts.ts';
import { audience, deliveryScope } from './delivery-proof.ts';
import { signature } from './review.ts';
export const dispatchId = z.string().regex(/^[0-9a-f]{32}$/);
const positive = z.number().int().positive();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const fields = {
  dispatchId,
  scope: deliveryScope,
  ref: key,
  requestId: key,
  content: digest,
  revision: positive,
  step: positive.max(101),
  final: z.boolean(),
};
export const observation = z.strictObject({ ...fields, recipients: audience });
export type Observation = z.infer<typeof observation>;
export const summary = z.strictObject({
  ...fields,
  observed: z.number().int().min(0).max(100),
  audience: digest,
});
export type Summary = z.infer<typeof summary>;
export const confirmation = z.strictObject({ summary, signature });
export type Confirmation = z.infer<typeof confirmation>;
export function receiptStatement(r: Summary) {
  return Buffer.from(JSON.stringify(['containment/observed-delivery/v1', summary.parse(r)]));
}
export function authenticReceipt(c: Pick<Config, 'witnessKey'>, input: Confirmation) {
  return verify(
    null,
    receiptStatement(input.summary),
    c.witnessKey,
    Buffer.from(input.signature, 'base64url'),
  );
}
