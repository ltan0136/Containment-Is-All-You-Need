import { verify } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { limits } from './admission.ts';
import { type Config, id, key, type Scope, scope, scopes } from './contracts.ts';
import { Problem } from './http.ts';
import { review, reviewers, signature, signedReview, validVote } from './review.ts';
import { attestation, witnessed } from './witness.ts';

export const safetyUpgrade = `
CREATE TABLE takeovers(
 id TEXT PRIMARY KEY, scope TEXT NOT NULL, generation INTEGER NOT NULL,
 opened INTEGER NOT NULL, entry TEXT NOT NULL, closed INTEGER, settlement TEXT,
 UNIQUE(scope,generation)
) STRICT;
CREATE UNIQUE INDEX one_open_takeover ON takeovers(scope) WHERE closed IS NULL;
`;

export const freeze = z.strictObject({
  id,
  scope,
  generation: z.number().int().nonnegative(),
  deadline: z.number().int().positive(),
});
export type Freeze = z.infer<typeof freeze>;
export const freezeCommand = z.strictObject({ order: freeze, proof: signature });
export const returnCommand = z.strictObject({ approval: signedReview, witness: attestation });
export const prepareReturn = z.strictObject({ scope, ref: key });
export function freezeStatement(order: Freeze) {
  return Buffer.from(JSON.stringify(['containment/freeze/v1', 'security', freeze.parse(order)]));
}

type Facts = { units: number; jobs: number; exposure: number; activeHolds: number };
export function safetyReader(db: DatabaseSync) {
  const last = db.prepare(
    'SELECT id,generation,closed FROM takeovers WHERE scope=? ORDER BY generation DESC LIMIT 1',
  );
  return (name: Scope) => {
    const row = last.get(name);
    const manual = row?.closed === null;
    return {
      generation: row ? Number(row.generation) + Number(!manual) : 0,
      manual,
      session: manual ? String(row?.id) : null,
    };
  };
}

export function safety(
  db: DatabaseSync,
  c: Config,
  facts: (name: Scope, ref: string, now: number) => Facts,
) {
  const state = safetyReader(db);
  function requireManaged(name: Scope) {
    const status = state(name);
    if (status.manual) throw new Problem(423, 'manual_takeover');
    return status.generation;
  }
  function enter(data: z.infer<typeof freezeCommand>, now: number) {
    const { order, proof } = data;
    const prior = db.prepare('SELECT entry FROM takeovers WHERE id=?').get(order.id);
    if (prior) {
      if (prior.entry !== JSON.stringify(data)) throw new Problem(409, 'order_id_reused');
      return { ...state(order.scope), replayed: true };
    }
    const current = state(order.scope);
    if (
      current.manual ||
      order.generation !== current.generation ||
      order.deadline <= now ||
      order.deadline > now + c.approvalMs
    )
      throw new Problem(409, 'stale_order');
    if (!verify(null, freezeStatement(order), c.reviewKeys.security, Buffer.from(proof, 'base64url')))
      throw new Problem(403, 'invalid_freeze_signature');
    db.prepare('INSERT INTO takeovers(id,scope,generation,opened,entry) VALUES(?,?,?,?,?)').run(
      order.id,
      order.scope,
      current.generation + 1,
      now,
      JSON.stringify(data),
    );
    return { ...state(order.scope), replayed: false };
  }
  function draft(name: Scope, ref: string, now: number, deadline = now + c.approvalMs) {
    const current = state(name);
    if (!current.manual || !current.session) throw new Problem(409, 'no_takeover');
    const action = scopes[name].risk;
    return review.parse({
      id: current.session,
      scope: name,
      ref,
      action,
      unit: limits[action].unit,
      purpose: 'resume',
      revision: current.generation,
      generation: current.generation,
      deadline,
      signals: 1,
      ticket: null,
      ...facts(name, ref, now),
    });
  }
  function resume(
    data: z.infer<typeof returnCommand>,
    now: number,
    probe: (name: Scope, ref: string, id: string) => void,
  ) {
    const {
      approval: { review: r, signatures },
      witness,
    } = data;
    if (r.purpose !== 'resume') throw new Problem(409, 'wrong_review_purpose');
    const prior = db
      .prepare('SELECT settlement FROM takeovers WHERE id=? AND scope=?')
      .get(r.id, r.scope);
    if (prior?.settlement === JSON.stringify(data)) return { ...state(r.scope), replayed: true };
    if (
      !isDeepStrictEqual(draft(r.scope, r.ref, now, r.deadline), r) ||
      !witnessed(c, r, witness, now) ||
      !reviewers.every((role) => validVote(c, role, r, signatures[role]))
    )
      throw new Problem(409, 'unverified_return');
    probe(r.scope, r.ref, r.id);
    db.prepare('UPDATE takeovers SET settlement=?,closed=? WHERE id=? AND closed IS NULL').run(
      JSON.stringify(data),
      now,
      r.id,
    );
    return { ...state(r.scope), replayed: false };
  }
  return { state, requireManaged, enter, draft, resume };
}
