import { createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { adjustment, type Config, receipt } from './contracts.ts';
import { Problem } from './http.ts';
import { type Review, review, signature } from './review.ts';

export const attestation = z.strictObject({ at: z.number().int().positive(), proof: signature });
export const maxAttestationAge = 15000;
function message(facts: Review, at: number) {
  return Buffer.from(JSON.stringify(['containment/ledger/v1', at, review.parse(facts)]));
}

// The ledger issues a receipt match for this exact review, without asserting that the
// incident is safe to release or that the controller's counts are correct.
export function witness(c: Config, db: DatabaseSync) {
  const key = readFileSync(c.network ? '/run/guard/witness.pem' : join(c.dir, 'witness.pem'));
  if (createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString() !== c.witnessKey)
    throw Error('Witness key does not match enrollment');
  const record = db.prepare('SELECT * FROM statements WHERE scope=? AND ref=?');
  const ticket = db.prepare('SELECT * FROM adjustments WHERE ticket=?');
  return (facts: Review) => {
    const now = Date.now();
    if (facts.deadline <= now || facts.deadline > now + c.approvalMs)
      throw new Problem(409, 'invalid_deadline');
    const row = record.get(facts.scope, facts.ref);
    if (!row) throw new Problem(409, 'missing_receipt');
    const original = receipt.parse(row);
    let units = original.units;
    if (facts.ticket) {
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
  const gap = result.data.at - Date.now();
  if (gap > 0 && gap <= 25) await delay(gap + 1);
}

export function witnessed(c: Config, facts: Review, raw: unknown, now: number) {
  const result = attestation.safeParse(raw);
  if (!result.success) return false;
  const { at, proof } = result.data;
  return (
    at <= now &&
    now - at < maxAttestationAge &&
    facts.deadline > now &&
    verify(null, message(facts, at), c.witnessKey, Buffer.from(proof, 'base64url'))
  );
}
