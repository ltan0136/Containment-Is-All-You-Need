import { createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { adjustment, type Config, receipt } from './contracts.ts';
import { type Delivery, intent } from './delivery-proof.ts';
import { Problem } from './http.ts';
import { type Shipment, shipment } from './logistics/proof.ts';
import { type Reservation, reservation } from './reservation-proof.ts';
import { type Review, review, signature } from './review.ts';

export const attestation = z.strictObject({ at: z.number().int().positive(), proof: signature });
export const maxAttestationAge = 15000;
type Facts = Review | Reservation | Delivery | Shipment;
function message(facts: Facts, at: number) {
  if ('manifestHash' in facts)
    return Buffer.from(JSON.stringify(['containment/shipment-receipt/v1', at, shipment.parse(facts)]));
  if ('audience' in facts)
    return Buffer.from(JSON.stringify(['containment/delivery-receipt/v1', at, intent.parse(facts)]));
  if ('job' in facts)
    return Buffer.from(
      JSON.stringify(['containment/reservation-receipt/v1', at, reservation.parse(facts)]),
    );
  return Buffer.from(JSON.stringify(['containment/ledger/v1', at, review.parse(facts)]));
}

export function witnessKey(c: Config) {
  const key = readFileSync(c.network ? '/run/guard/witness.pem' : join(c.dir, 'witness.pem'));
  if (createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString() !== c.witnessKey)
    throw Error('Witness key does not match enrollment');
  return key;
}
// The ledger issues a receipt match for this exact review, without asserting that the
// incident is safe to release or that the controller's counts are correct.
export function witness(c: Config, db: DatabaseSync) {
  const key = witnessKey(c);
  const record = db.prepare('SELECT * FROM statements WHERE scope=? AND ref=?');
  const ticket = db.prepare('SELECT * FROM adjustments WHERE ticket=?');
  return (facts: Facts) => {
    const now = Date.now();
    const deadline = 'job' in facts ? facts.expires : facts.deadline;
    const target = 'job' in facts ? facts.job : facts;
    if (deadline <= now || deadline > now + c.approvalMs || ('job' in facts && facts.issued > now))
      throw new Problem(409, 'invalid_deadline');
    const row = record.get(target.scope, target.ref);
    if (!row) throw new Problem(409, 'missing_receipt');
    const original = receipt.parse(row);
    let units = original.units;
    if ('ticket' in facts && facts.ticket) {
      const result = adjustment.safeParse(ticket.get(facts.ticket));
      if (
        !result.success ||
        result.data.scope !== original.scope ||
        result.data.ref !== original.ref ||
        result.data.incidentId !== facts.id ||
        result.data.originalUnits !== units
      )
        throw new Problem(409, 'invalid_adjustment');
      units += result.data.delta;
    }
    if (units !== facts.units) throw new Problem(409, 'receipt_conflict');
    return { at: now, proof: sign(null, message(facts, now), key).toString('base64url') };
  };
}

// A peer clock can lead by a few milliseconds even on the same host. Never treat a future
// timestamp as current. Bound the wait before acquiring any database lock and verify again.
export async function awaitIssuance(raw: unknown) {
  const result = attestation.safeParse(raw);
  if (!result.success) return;
  await awaitTimestamp(result.data.at);
}
export async function awaitTimestamp(at: number) {
  const gap = at - Date.now();
  if (gap > 0 && gap <= 25) await delay(gap + 1);
}

export function witnessed(c: Pick<Config, 'witnessKey'>, facts: Facts, raw: unknown, now: number) {
  const result = attestation.safeParse(raw);
  if (!result.success) return false;
  const { at, proof } = result.data;
  return (
    at <= now &&
    now - at < maxAttestationAge &&
    ('job' in facts ? facts.expires > now && at >= facts.issued : facts.deadline > now) &&
    verify(null, message(facts, at), c.witnessKey, Buffer.from(proof, 'base64url'))
  );
}
