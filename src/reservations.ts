import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type admission, exposureOf, limits } from './admission.ts';
import { type Config, type Operation, type Scope, scopes } from './contracts.ts';
import { transaction } from './db.ts';
import { authorize, Problem } from './http.ts';
import type { identities } from './identity.ts';
import {
  authorizedReservation,
  plannedOperation,
  type Reservation,
  reservation,
  reservationCap,
  reservationMs,
} from './reservation-proof.ts';
import { authorizations } from './review.ts';
import { safetyReader } from './safety.ts';
import { attestation, awaitIssuance, witnessed } from './witness.ts';

export const reservationUpgrade = `
CREATE TABLE reservations(
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, requestId TEXT NOT NULL,
  principal TEXT NOT NULL REFERENCES clients(principal),
  volume INTEGER NOT NULL CHECK(volume>0),expires INTEGER NOT NULL,proof TEXT NOT NULL,
  spent INTEGER, retired TEXT, CHECK(spent IS NULL OR retired IS NULL),
  UNIQUE(scope,requestId)
) STRICT;
CREATE INDEX booked ON reservations(scope,expires) WHERE spent IS NULL AND retired IS NULL;
CREATE INDEX holds_by_scope ON holds(scope);
CREATE TRIGGER cancel_on_hold AFTER INSERT ON holds BEGIN
  UPDATE reservations SET retired='hold' WHERE scope=NEW.scope AND spent IS NULL AND retired IS NULL;
END;
CREATE TRIGGER cancel_on_takeover AFTER INSERT ON takeovers BEGIN
  UPDATE reservations SET retired='takeover' WHERE scope=NEW.scope AND spent IS NULL AND retired IS NULL;
END;
CREATE TRIGGER cancel_on_revocation AFTER UPDATE OF revoked ON clients WHEN NEW.revoked IS NOT NULL BEGIN
  UPDATE reservations SET retired='revocation' WHERE principal=NEW.principal AND spent IS NULL AND retired IS NULL;
END;
CREATE TRIGGER core_precedence AFTER INSERT ON operations WHEN NEW.units IS NOT NULL BEGIN
  UPDATE reservations SET retired='core' WHERE scope=NEW.scope AND requestId=NEW.requestId AND spent IS NULL AND retired IS NULL;
END;
`;
export const booking = z.strictObject({
  intent: reservation,
  signatures: authorizations,
  witness: attestation,
});

export function reservationReader(db: DatabaseSync) {
  const commitments = db.prepare(`SELECT count(*) AS jobs,coalesce(sum(volume),0) AS volume
    FROM reservations WHERE scope=? AND expires>? AND spent IS NULL AND retired IS NULL`);
  return (name: Scope, now: number) => {
    const row = commitments.get(name, now);
    if (!row) throw Error('Missing reservation totals');
    return { jobs: Number(row.jobs), volume: Number(row.volume) };
  };
}

export function reservations(
  app: FastifyInstance,
  db: DatabaseSync,
  c: Config,
  client: ReturnType<typeof identities>,
  budget: ReturnType<typeof admission>,
  temporary: (name: Scope, now: number) => { jobs: number; volume: number } | null,
) {
  const usage = reservationReader(db);
  const state = safetyReader(db);
  const anchor = db.prepare(
    'SELECT units FROM operations WHERE scope=? AND ref=? AND units IS NOT NULL',
  );
  const prior = db.prepare('SELECT 1 FROM operations WHERE scope=? AND requestId=?');
  const identity = db.prepare(
    'SELECT expires FROM clients WHERE principal=? AND scope=? AND revoked IS NULL',
  );
  const holds = db.prepare(
    'SELECT count(*) AS n,count(*) FILTER (WHERE released=0) AS active FROM holds WHERE scope=?',
  );
  const existing = db.prepare('SELECT * FROM reservations WHERE scope=? AND requestId=?');
  const save = db.prepare(
    'INSERT INTO reservations(id,scope,requestId,principal,volume,expires,proof) VALUES(?,?,?,?,?,?,?)',
  );
  const spend = db.prepare(
    'UPDATE reservations SET spent=? WHERE id=? AND spent IS NULL AND retired IS NULL AND expires>?',
  );

  function terms(job: Operation, principal: string, id: string, issued: number, now: number) {
    const { scope: name, requestId } = job;
    if (c.reserve !== name) throw new Problem(403, 'reservations_disabled');
    const current = state(name);
    if (current.manual) throw new Problem(423, 'manual_takeover');
    const restrictions = holds.get(name);
    if (restrictions?.active !== 0) throw new Problem(423, 'scoped_hold');
    const expires = issued + reservationMs;
    const actor = identity.get(principal, name);
    if (!actor || Number(actor.expires) < expires) throw new Problem(403, 'identity_too_short');
    if (issued > now || expires <= now) throw new Problem(409, 'stale_reservation');
    if (prior.get(name, requestId) || existing.get(name, requestId))
      throw new Problem(409, 'request_id_reused');
    const record = anchor.get(name, job.ref);
    if (!record) throw new Problem(409, 'missing_reference');
    const units = Number(record.units);
    const volume = exposureOf(job, units);
    const cap = reservationCap(name);
    const pending = usage(name, now);
    if (volume <= 0 || pending.jobs + 1 > cap.jobs || pending.volume + volume > cap.volume)
      throw new Problem(423, 'reservation_limit');
    budget.check(name, volume, now, temporary(name, now), pending);
    return reservation.parse({
      id,
      principal,
      job,
      units,
      volume,
      unit: limits[scopes[name].risk].unit,
      issued,
      expires,
      generation: current.generation,
      holdCount: restrictions.n,
    });
  }
  function check(r: Reservation, now: number) {
    const expected = terms(r.job, r.principal, r.id, r.issued, now);
    if (!isDeepStrictEqual(expected, r)) throw new Problem(409, 'reservation_changed');
  }
  app.post('/v1/reservations/prepare', async (req) => {
    const actor = client(req, (req.body as { scope?: unknown } | null)?.scope);
    if (!actor) throw new Problem(403, 'named_client_required');
    const job = plannedOperation.parse(req.body);
    return transaction(db, () => {
      const now = Date.now();
      return terms(job, actor, randomUUID(), now, now);
    });
  });
  app.post('/v1/reservations/check', async (req) => {
    authorize(req, c.tokens, 'inspector');
    const r = reservation.parse(req.body);
    transaction(db, () => check(r, Date.now()));
    return { matched: true, id: r.id };
  });
  app.post('/v1/reservations', async (req) => {
    const actor = client(
      req,
      (req.body as { intent?: { job?: { scope?: unknown } } } | null)?.intent?.job?.scope,
    );
    const input = booking.parse(req.body);
    const { intent: r, signatures, witness } = input;
    if (!actor || actor !== r.principal) throw new Problem(403, 'named_client_required');
    await awaitIssuance(witness);
    return transaction(db, () => {
      const now = Date.now();
      const proof = JSON.stringify(input);
      const row = db.prepare('SELECT * FROM reservations WHERE id=?').get(r.id);
      if (row) {
        if (row.proof !== proof) throw new Problem(409, 'reservation_id_reused');
        const status =
          row.spent !== null
            ? 'spent'
            : row.retired !== null
              ? 'retired'
              : r.expires <= now
                ? 'expired'
                : 'reserved';
        return { id: r.id, expires: r.expires, replayed: true, status };
      }
      check(r, now);
      if (!authorizedReservation(c, r, signatures) || !witnessed(c, r, witness, now))
        throw new Problem(403, 'unverified_reservation');
      save.run(r.id, r.job.scope, r.job.requestId, actor, r.volume, r.expires, proof);
      return { id: r.id, expires: r.expires, replayed: false, status: 'reserved' };
    });
  });

  // Called under the same write lock as the business insert. A subsequent denial rolls back this debit.
  function allocate(o: Operation, actor: string | undefined, now: number) {
    const row = existing.get(o.scope, o.requestId);
    if (row) {
      if (row.principal !== actor) throw new Problem(403, 'reserved_identity');
      const { intent } = booking.parse(JSON.parse(String(row.proof)));
      if (!isDeepStrictEqual(intent.job, o)) throw new Problem(409, 'reserved_payload');
      if (!spend.run(now, row.id, now).changes) throw new Problem(409, 'inactive_reservation');
    }
    return usage(o.scope, now);
  }
  function replay(o: Operation, actor: string | undefined) {
    const row = existing.get(o.scope, o.requestId);
    if (row && row.principal !== actor) throw new Problem(403, 'reserved_identity');
  }
  return { usage, allocate, replay };
}
