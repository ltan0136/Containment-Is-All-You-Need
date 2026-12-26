import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { admission, admissionUpgrade, exposureOf } from '../admission.ts';
import { observations } from '../analysis/features.ts';
import { auditAccess, auditUpgrade } from '../audit.ts';
import {
  type Config,
  type Hold,
  hold,
  id,
  key,
  type Operation,
  operation,
  scope,
  scopes,
} from '../contracts.ts';
import { database, transaction } from '../db.ts';
import { authorize, Problem, server } from '../http.ts';
import { identities, identityUpgrade } from '../identity.ts';

import { leases, leaseUpgrade } from '../leases.ts';
import { reviewers, signedReview, validVote } from '../review.ts';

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
  ]);
  const budget = admission(db);
  const sample = observations(db);
  const temporary = leases(db, c.autonomy, sample);
  const app = server(c.network ? 'gateway' : undefined);
  auditAccess(app, db);
  const authorizeClient = identities(app, db, c);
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

  // Both the hold and each business write serialize on the gateway database.
  // A replay of a committed request returns its original result, never a second effect.
  function commit(o: Operation, trialId?: string) {
    const previous = oldRequest.get(o.scope, o.requestId);
    if (previous) {
      if (
        previous.action !== o.action ||
        previous.ref !== o.ref ||
        previous.quantity !== (o.quantity ?? null) ||
        previous.units !== (o.units ?? null)
      )
        throw new Problem(409, 'request_id_reused');
      return { seq: previous.seq, replayed: true };
    }
    const anchor = lookup.get(o.scope, o.ref);
    const now = Date.now();
    let exposure: number | null = null;
    if (o.action === scopes[o.scope].risk) {
      if (!anchor) throw new Problem(409, 'missing_reference');
      if (!trialId && active.get(o.scope, o.action)?.n) throw new Problem(423, 'scoped_hold');
      exposure = exposureOf(o, Number(anchor.units));
      if (!trialId) budget.check(o.scope, exposure, now, temporary.active(o.scope, now));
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

  app.post('/v1/operations', async (req) => {
    authorizeClient(req, (req.body as { scope?: unknown } | null)?.scope);
    const o = operation.parse(req.body);
    return transaction(db, () => commit(o));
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
    return transaction(db, () => temporary.request(req.body, Date.now()));
  });
  app.get('/v1/budgets/:scope', async (req) => {
    authorize(req, c.tokens, 'executor');
    const name = z.object({ scope }).parse(req.params).scope;
    const now = Date.now();
    return {
      ...budget.read(name, now),
      temporary: temporary.active(name, now),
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
      db.prepare('UPDATE holds SET released=1 WHERE id=?').run(h.id);
      return read(h.id);
    });
  });
  app.post('/v1/trials', async (req) => {
    authorize(req, c.tokens, 'executor');
    const { target, ref, approval, witness } = trialCommand.parse(req.body);
    await awaitIssuance(witness);
    return transaction(db, () => {
      if (requireSame(target).released) throw new Problem(409, 'inactive_hold');
      if (!approval) throw new Problem(409, 'signed_review_required');
      const { review: r, signatures } = approval;
      const now = Date.now();
      const anchor = db.prepare('SELECT anchor FROM holds WHERE id=?').get(target.id)?.anchor;
      const totals = budget.read(target.scope, now).usage;
      if (
        r.id !== target.id ||
        r.scope !== target.scope ||
        r.action !== target.action ||
        r.ref !== ref ||
        (anchor !== null && anchor !== ref) ||
        !witnessed(c, r, witness, now) ||
        r.units !== lookup.get(target.scope, ref)?.units ||
        r.exposure !== totals.volume ||
        r.jobs !== totals.jobs ||
        !reviewers.every((role) => validVote(c, role, r, signatures[role]))
      )
        throw new Problem(409, 'unverified_review');
      const requestId = randomUUID();
      const input = { scope: target.scope, action: target.action, ref, requestId };
      // Only this savepoint can exercise the restricted insert. No real external effect is allowed here.
      db.exec('SAVEPOINT trial');
      try {
        const r = commit(input, target.id);
        if (r.replayed || !oldRequest.get(target.scope, requestId))
          throw new Problem(409, 'trial_failed');
      } finally {
        db.exec('ROLLBACK TO trial; RELEASE trial');
      }
      if (oldRequest.get(target.scope, requestId)) throw new Problem(409, 'trial_leaked');
      try {
        commit(input);
      } catch (e) {
        if (e instanceof Problem && e.message === 'scoped_hold') {
          db.prepare(
            'INSERT INTO authorized_trials(id,proof,witness) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET proof=excluded.proof,witness=excluded.witness',
          ).run(target.id, JSON.stringify(approval), JSON.stringify(witness));
          db.prepare('UPDATE holds SET anchor=? WHERE id=? AND anchor IS NULL').run(ref, target.id);
          return { id: target.id, ref, rolledBack: true, stillBlocked: true };
        }
        throw e;
      }
      throw new Problem(409, 'hold_bypassed');
    });
  });
  return app;
}
