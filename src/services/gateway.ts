import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { admission, admissionUpgrade, exposureOf } from '../admission.ts';
import { observations } from '../analysis/features.ts';
import { auditAccess, auditUpgrade } from '../audit.ts';
import { gatewayReader } from '../continuity.ts';
import {
  type Config,
  depot,
  type Hold,
  hold,
  id,
  key,
  type Operation,
  operation,
  type Scope,
  scope,
  scopes,
} from '../contracts.ts';
import { database, transaction } from '../db.ts';
import { deliveries, deliveryUpgrade } from '../deliveries.ts';
import { settlementUpgrade } from '../delivery-status.ts';
import { authorize, Problem, server } from '../http.ts';
import { identities, identityUpgrade } from '../identity.ts';

import { leases, leaseUpgrade, proposal } from '../leases.ts';
import { warehouse } from '../logistics/gateway.ts';
import { warehouseUpgrade } from '../logistics/inventory.ts';
import { reservations, reservationUpgrade } from '../reservations.ts';
import { type Review, review, reviewers, signedReview, validVote } from '../review.ts';

import { freezeCommand, prepareReturn, returnCommand, safety, safetyUpgrade } from '../safety.ts';
import { attestation, awaitIssuance, witnessed } from '../witness.ts';

const anchoredHold = hold.safeExtend({ ref: key });
const command = z.strictObject({ target: hold, ref: key, approval: signedReview.optional() });
const trialCommand = command.extend({ witness: attestation.optional() });
const schema = `
CREATE TABLE operations(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 scope TEXT NOT NULL, ref TEXT NOT NULL, action TEXT NOT NULL,
 requestId TEXT NOT NULL, units INTEGER, at INTEGER NOT NULL,
 UNIQUE(scope,requestId)
) STRICT;
CREATE UNIQUE INDEX core_reference ON operations(scope,ref) WHERE units IS NOT NULL;
CREATE TABLE holds(
 id TEXT PRIMARY KEY, scope TEXT NOT NULL, action TEXT NOT NULL, released INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX active_holds ON holds(scope,action) WHERE released=0;`;

export function gateway(c: Config) {
  const db = database(c.dir, 'gateway', schema, [
    admissionUpgrade,
    'CREATE TABLE authorized_trials(id TEXT PRIMARY KEY REFERENCES holds(id),proof TEXT NOT NULL) STRICT;',
    auditUpgrade + identityUpgrade,
    'CREATE INDEX observation_window ON operations(scope,action,at);',
    leaseUpgrade,
    'ALTER TABLE holds ADD COLUMN anchor TEXT; ALTER TABLE authorized_trials ADD COLUMN witness TEXT;',
    safetyUpgrade,
    reservationUpgrade,
    deliveryUpgrade,
    settlementUpgrade,
    warehouseUpgrade,
  ]);
  const budget = admission(db);
  const sample = observations(db);
  const temporary = leases(db, c.autonomy, sample);
  const app = server(c.network ? 'gateway' : undefined);
  auditAccess(app, db);
  const authorizeClient = identities(app, db, c);
  const booked = reservations(app, db, c, authorizeClient, budget, temporary.active);
  app.addHook('onClose', async () => db.close());
  const lookup = db.prepare(
    'SELECT scope,ref,units FROM operations WHERE scope=? AND ref=? AND units IS NOT NULL',
  );
  const oldRequest = db.prepare(
    'SELECT seq,ref,action,units,quantity FROM operations WHERE scope=? AND requestId=?',
  );
  const active = db.prepare(
    'SELECT count(*) AS n FROM holds WHERE scope=? AND action=? AND released=0',
  );
  const safetyMode = safety(db, c, (name, ref, now) => {
    const row = lookup.get(name, ref);
    if (!row) throw new Problem(404, 'unknown_reference');
    const usage = budget.read(name, now).usage;
    return {
      jobs: Number(usage.jobs),
      exposure: Number(usage.volume),
      activeHolds: Number(active.get(name, scopes[name].risk)?.n),
      units: Number(row.units),
    };
  });
  const insert = db.prepare(
    'INSERT INTO operations(scope,ref,action,requestId,units,at,quantity,exposure) VALUES(?,?,?,?,?,?,?,?)',
  );
  function read(id: string) {
    const row = db.prepare('SELECT * FROM holds WHERE id=?').get(id);
    if (!row) throw new Problem(404, 'unknown_hold');
    return {
      scope: row.scope,
      action: row.action,
      id: row.id,
      released: row.released === 1,
      remaining: active.get(row.scope, row.action)?.n,
    };
  }
  function requireSame(h: Hold) {
    const row = read(h.id);
    if (row.scope !== h.scope || row.action !== h.action) throw new Problem(409, 'hold_target_changed');
    return row;
  }

  // Reviewers can check a proposed statement without gaining execution authority.
  // The final trial repeats this check inside the same transaction as the probe.
  function requireImpact(r: Review, now: number) {
    const target = hold.parse({ id: r.id, scope: r.scope, action: r.action });
    if (requireSame(target).released) throw new Problem(409, 'inactive_hold');
    const anchor = db.prepare('SELECT anchor FROM holds WHERE id=?').get(r.id)?.anchor;
    const totals = budget.read(r.scope, now).usage;
    if (
      r.purpose !== undefined ||
      r.activeHolds !== undefined ||
      r.deadline <= now ||
      r.deadline > now + c.approvalMs ||
      (r.generation ?? 0) !== safetyMode.requireManaged(r.scope) ||
      (anchor !== null && anchor !== r.ref) ||
      r.units !== lookup.get(r.scope, r.ref)?.units ||
      r.exposure !== totals.volume ||
      r.jobs !== totals.jobs
    )
      throw new Problem(409, 'unverified_review');
  }
  app.post('/v1/review-checks', async (req) => {
    authorize(req, c.tokens, 'inspector');
    const facts = review.parse(req.body);
    requireImpact(facts, Date.now());
    return { matched: true, id: facts.id };
  });

  // Both the hold and each business write serialize on the gateway database.
  // A replay of a committed request returns its original result, never a second effect.
  function commit(o: Operation, trialId?: string, actor?: string, selectedSize?: number) {
    const isDepot = scopes[o.scope].risk === 'dispatch_parcels';
    if (isDepot && o.units !== undefined && !actor) throw new Problem(403, 'named_client_required');
    const previous = oldRequest.get(o.scope, o.requestId);
    if (previous) {
      if (
        previous.action !== o.action ||
        previous.ref !== o.ref ||
        previous.quantity !== (o.quantity ?? null) ||
        previous.units !== (o.units ?? null)
      )
        throw new Problem(409, 'request_id_reused');
      if (o.action === scopes[o.scope].risk) {
        if (isDepot) throw new Problem(403, 'manifest_required');
        if (protectedScope(o.scope)) throw new Problem(403, 'delivery_required');
        booked.replay(o, actor);
      }
      return { seq: previous.seq, replayed: true };
    }
    const anchor = lookup.get(o.scope, o.ref);
    const now = Date.now();
    let exposure: number | null = null;
    if (o.action === scopes[o.scope].risk) {
      if (!anchor) throw new Problem(409, 'missing_reference');
      if (!trialId) safetyMode.requireManaged(o.scope);
      if (!trialId && active.get(o.scope, o.action)?.n) throw new Problem(423, 'scoped_hold');
      if (!trialId && isDepot && selectedSize === undefined)
        throw new Problem(403, 'manifest_required');
      if (!trialId && selectedSize === undefined && protectedScope(o.scope))
        throw new Problem(403, 'delivery_required');
      exposure = selectedSize ?? exposureOf(o, Number(anchor.units));
      if (!trialId)
        budget.check(
          o.scope,
          exposure,
          now,
          temporary.active(o.scope, now),
          booked.allocate(o, actor, now),
        );
    } else if (anchor) throw new Problem(409, 'duplicate_reference');
    const seq = insert.run(
      o.scope,
      o.ref,
      o.action,
      o.requestId,
      o.units ?? null,
      now,
      o.quantity ?? null,
      exposure,
    ).lastInsertRowid;
    return { seq, replayed: false };
  }

  const { protectedScope, counts: deliveryCounts } = deliveries(
    app,
    db,
    c,
    authorizeClient,
    (job, actor, size) => commit(job, undefined, actor, size),
  );

  const stock = warehouse(app, db, c, authorizeClient, (job, actor, size) =>
    commit(job, undefined, actor, size),
  );

  // Exercise the real insert in a savepoint. A second normal attempt must still be denied.
  function probe(name: Scope, ref: string, id: string, reason: 'manual_takeover' | 'scoped_hold') {
    const requestId = randomUUID();
    const input = { scope: name, action: scopes[name].risk, ref, requestId };
    db.exec('SAVEPOINT trial');
    try {
      const r = commit(input, id);
      if (r.replayed || !oldRequest.get(name, requestId)) throw new Problem(409, 'trial_failed');
    } finally {
      db.exec('ROLLBACK TO trial; RELEASE trial');
    }
    if (oldRequest.get(name, requestId)) throw new Problem(409, 'trial_leaked');
    try {
      commit(input);
    } catch (e) {
      if (e instanceof Problem && e.message === reason) return;
      throw e;
    }
    throw new Problem(409, 'restriction_bypassed');
  }
  app.get('/v1/safety/:scope', async (req) => {
    authorize(req, c.tokens, 'guardian');
    const name = z.object({ scope }).parse(req.params).scope;
    return {
      ...safetyMode.state(name),
      ...budget.read(name, Date.now()),
      activeHolds: active.get(name, scopes[name].risk)?.n,
    };
  });
  app.post('/v1/safety/freeze', async (req) => {
    authorize(req, c.tokens, 'guardian');
    const data = freezeCommand.parse(req.body);
    return transaction(db, () => safetyMode.enter(data, Date.now()));
  });
  app.post('/v1/safety/prepare', async (req) => {
    authorize(req, c.tokens, 'guardian');
    const { scope: name, ref } = prepareReturn.parse(req.body);
    return transaction(db, () => safetyMode.draft(name, ref, Date.now()));
  });
  app.post('/v1/safety/resume', async (req) => {
    authorize(req, c.tokens, 'guardian');
    const data = returnCommand.parse(req.body);
    await awaitIssuance(data.witness);
    return transaction(db, () =>
      safetyMode.resume(data, Date.now(), (name, ref, id) => probe(name, ref, id, 'manual_takeover')),
    );
  });
  app.post('/v1/operations', async (req) => {
    const actor = authorizeClient(req, (req.body as { scope?: unknown } | null)?.scope);
    const o = operation.parse(req.body);
    return transaction(db, () => commit(o, undefined, actor));
  });
  app.post('/v1/confirmations', async (req) => {
    const actor = authorizeClient(req, (req.body as { scope?: unknown } | null)?.scope);
    const o = operation.parse(req.body);
    if (scopes[o.scope].risk === 'dispatch_parcels' && !actor)
      throw new Problem(403, 'named_client_required');
    if (o.action !== scopes[o.scope].core) throw new Problem(400, 'expected_core');
    const prior = oldRequest.get(o.scope, o.requestId);
    if (!prior) throw new Problem(404, 'unknown_request');
    if (prior.ref !== o.ref || prior.units !== o.units || prior.action !== o.action)
      throw new Problem(409, 'receipt_mismatch');
    return { seq: prior.seq, replayed: true };
  });
  app.get('/v1/records/:scope/:ref', async (req) => {
    authorize(req, c.tokens, 'executor');
    const p = z.object({ scope, ref: key }).parse(req.params);
    const result = lookup.get(p.scope, p.ref);
    if (!result) throw new Problem(404, 'missing_order');
    return result;
  });
  app.get('/v1/observations/:scope', async (req) => {
    authorize(req, c.tokens, 'analyst');
    return sample(z.object({ scope }).parse(req.params).scope, Date.now());
  });
  app.post('/v1/proposals', async (req) => {
    authorize(req, c.tokens, 'proposer');
    const input = proposal.parse(req.body);
    return transaction(db, () => {
      safetyMode.requireManaged(input.scope);
      return temporary.request(input, Date.now());
    });
  });
  // Reuse the admission readers without exposing session IDs, grant IDs or receipts.
  const evidence = gatewayReader(db, (name, now) => ({
    usage: budget.read(name, now).usage,
    reserved: booked.usage(name, now),
    activeHolds: active.get(name, scopes[name].risk)?.n,
    manual: safetyMode.state(name).manual,
    temporaryUntil: temporary.active(name, now)?.expires ?? null,
  }));
  app.get('/v1/continuity', async (req) => {
    authorize(req, c.tokens, 'continuity');
    return evidence(Date.now());
  });
  app.get('/v1/budgets/:scope', async (req) => {
    authorize(req, c.tokens, 'executor');
    const name = z.object({ scope }).parse(req.params).scope;
    const now = Date.now();
    return {
      ...budget.read(name, now),
      reserved: booked.usage(name, now),
      inventory: scopes[name].risk === 'dispatch_parcels' ? stock(depot.parse(name)) : undefined,
      deliveryRequired: protectedScope(name),
      delivery: protectedScope(name) ? deliveryCounts(name) : undefined,
      temporary: temporary.active(name, now),
      safety: safetyMode.state(name),
      activeHolds: active.get(name, scopes[name].risk)?.n,
    };
  });
  app.get('/v1/journal', async (req) => {
    authorize(req, c.tokens, 'journal');
    const { after } = z.strictObject({ after: z.coerce.number().int().nonnegative() }).parse(req.query);
    return db
      .prepare('SELECT seq,scope,ref,action,at FROM operations WHERE seq>? ORDER BY seq LIMIT 100')
      .all(after);
  });
  app.get('/v1/holds/:id', async (req) => {
    authorize(req, c.tokens, 'executor');
    return read(z.object({ id }).parse(req.params).id);
  });
  app.post('/v1/holds', async (req) => {
    authorize(req, c.tokens, 'executor');
    const h = anchoredHold.parse(req.body);
    return transaction(db, () => {
      safetyMode.requireManaged(h.scope);
      // A late retry never reactivates a released command.
      db.prepare(
        'INSERT INTO holds(id,scope,action,anchor) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING',
      ).run(h.id, h.scope, h.action, h.ref);
      const row = requireSame(h);
      const anchor = db.prepare('SELECT anchor FROM holds WHERE id=?').get(h.id)?.anchor;
      if (anchor !== null && h.ref !== anchor) throw new Problem(409, 'hold_reference_changed');
      if (row.released) throw new Problem(409, 'retired_command');
      return row;
    });
  });
  app.post('/v1/releases', async (req) => {
    authorize(req, c.tokens, 'release');
    const { target: h, ref, approval } = command.parse(req.body);
    return transaction(db, () => {
      const prior = requireSame(h);
      if (
        !approval ||
        approval.review.ref !== ref ||
        db.prepare('SELECT proof FROM authorized_trials WHERE id=? AND witness IS NOT NULL').get(h.id)
          ?.proof !== JSON.stringify(approval)
      )
        throw new Problem(409, 'trial_required');
      if (prior.released) return prior;
      if ((approval.review.generation ?? 0) !== safetyMode.requireManaged(h.scope))
        throw new Problem(409, 'stale_generation');
      db.prepare('UPDATE holds SET released=1 WHERE id=?').run(h.id);
      return read(h.id);
    });
  });
  app.post('/v1/trials', async (req) => {
    authorize(req, c.tokens, 'executor');
    const { target, ref, approval, witness } = trialCommand.parse(req.body);
    await awaitIssuance(witness);
    return transaction(db, () => {
      if (!approval) throw new Problem(409, 'signed_review_required');
      const { review: r, signatures } = approval;
      const now = Date.now();
      requireImpact(r, now);
      if (
        r.id !== target.id ||
        r.scope !== target.scope ||
        r.action !== target.action ||
        r.ref !== ref ||
        !witnessed(c, r, witness, now) ||
        !reviewers.every((role) => validVote(c, role, r, signatures[role]))
      )
        throw new Problem(409, 'unverified_review');
      probe(target.scope, ref, target.id, 'scoped_hold');
      db.prepare(
        'INSERT INTO authorized_trials(id,proof,witness) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET proof=excluded.proof,witness=excluded.witness',
      ).run(target.id, JSON.stringify(approval), JSON.stringify(witness));
      db.prepare('UPDATE holds SET anchor=? WHERE id=? AND anchor IS NULL').run(ref, target.id);
      return { id: target.id, ref, rolledBack: true, stillBlocked: true };
    });
  });
  return app;
}
