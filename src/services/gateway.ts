import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { admission, admissionUpgrade, exposureOf } from '../admission.ts';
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
  const db = database(c.dir, 'gateway', schema, [admissionUpgrade]);
  const budget = admission(db);
  const app = server();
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
      if (!trialId) budget.check(o.scope, exposure, now);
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
    authorize(req, c.tokens, 'client');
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
  app.get('/v1/budgets/:scope', async (req) => {
    authorize(req, c.tokens, 'executor');
    return budget.read(z.object({ scope }).parse(req.params).scope, Date.now());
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
    const h = hold.parse(req.body);
    return transaction(db, () => {
      // A late retry never reactivates a released command.
      db.prepare('INSERT INTO holds(id,scope,action) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING').run(
        h.id,
        h.scope,
        h.action,
      );
      const row = requireSame(h);
      if (row.released) throw new Problem(409, 'retired_command');
      return row;
    });
  });
  app.post('/v1/releases', async (req) => {
    authorize(req, c.tokens, 'release');
    const { target: h, ref } = z.strictObject({ target: hold, ref: key }).parse(req.body);
    return transaction(db, () => {
      const prior = requireSame(h);
      if (prior.released) return prior;
      if (!db.prepare('SELECT 1 FROM trials WHERE id=? AND ref=?').get(h.id, ref))
        throw new Problem(409, 'trial_required');
      db.prepare('UPDATE holds SET released=1 WHERE id=?').run(h.id);
      return read(h.id);
    });
  });
  app.post('/v1/trials', async (req) => {
    authorize(req, c.tokens, 'executor');
    const { target, ref } = z.strictObject({ target: hold, ref: key }).parse(req.body);
    return transaction(db, () => {
      if (requireSame(target).released) throw new Problem(409, 'inactive_hold');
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
          db.prepare('INSERT OR IGNORE INTO trials VALUES(?,?)').run(target.id, ref);
          return { id: target.id, ref, rolledBack: true, stillBlocked: true };
        }
        throw e;
      }
      throw new Problem(409, 'hold_bypassed');
    });
  });
  return app;
}
