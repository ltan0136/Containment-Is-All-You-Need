import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Config, key, operation, type Scope, scopes } from './contracts.ts';
import { transaction } from './db.ts';
import { authorize, call, Problem } from './http.ts';

export const intakeUpgrade = `
CREATE TABLE outlet(singleton INTEGER PRIMARY KEY CHECK(singleton=1),scope TEXT NOT NULL) STRICT;
INSERT INTO outlet SELECT 1,'store-A17' WHERE EXISTS(SELECT 1 FROM receipts);
CREATE TABLE intake(requestId TEXT PRIMARY KEY,ref TEXT NOT NULL UNIQUE,units INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','committed','review')), seq INTEGER,
 received INTEGER NOT NULL,due INTEGER NOT NULL,attempts INTEGER NOT NULL,reason TEXT) STRICT;
CREATE INDEX intake_due ON intake(due) WHERE state='pending';
CREATE INDEX intake_volume ON intake(units) WHERE state='pending';
CREATE INDEX by_receipt_reference ON receipts(ref,action);
`;

export const intakeLimits = {
  checkout: { single: 100000, total: 1000000 },
  collect: { single: 100000, total: 1000000 },
  publish: { single: 100, total: 1000 },
  receive_stock: { single: 100, total: 1000 },
  statement: { single: 5, total: 50 },
} as const;
export const pendingLimit = 100;
export const pendingMs = 300000;
export const ack = z.strictObject({ seq: z.number().int().positive(), replayed: z.boolean() });
const intent = z.strictObject({ requestId: key, ref: key, units: z.number().int().nonnegative() });
type Intent = z.infer<typeof intent>;

export function receipts(db: DatabaseSync) {
  const save = db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING');
  const same = db.prepare(
    'SELECT 1 FROM receipts WHERE requestId=? AND seq=? AND ref=? AND action=? AND quantity=?',
  );
  return (id: string, seq: number, ref: string, action: string, units: number) => {
    save.run(id, seq, ref, action, units);
    if (!same.get(id, seq, ref, action, units)) throw new Problem(409, 'receipt_conflict');
  };
}

export function intake(app: FastifyInstance, db: DatabaseSync, c: Config, token: string, name: Scope) {
  const action = scopes[name].core;
  const ceiling = intakeLimits[action];
  db.prepare('INSERT INTO outlet VALUES(1,?) ON CONFLICT DO NOTHING').run(name);
  if (db.prepare('SELECT scope FROM outlet').get()?.scope !== name) throw Error('Outlet scope changed');
  const save = receipts(db);
  const read = db.prepare(
    'SELECT requestId,ref,units,state,seq,received,attempts,reason FROM intake WHERE requestId=?',
  );
  const usage = db.prepare(
    "SELECT count(*) AS n, coalesce(sum(units),0) AS total FROM intake WHERE state='pending'",
  );
  const due = db.prepare(
    "SELECT requestId,ref,units,received,attempts FROM intake WHERE state='pending' AND due<=? ORDER BY due,rowid LIMIT 8",
  );
  const review = db.prepare(
    "UPDATE intake SET state='review',reason=? WHERE requestId=? AND state='pending'",
  );
  const later = db.prepare(
    "UPDATE intake SET due=?,attempts=attempts+1 WHERE requestId=? AND state='pending'",
  );
  const next = db.prepare("INSERT INTO intake VALUES(?,?,?,'pending',NULL,?,?,0,NULL)");
  const confirmed = db.prepare(
    "UPDATE intake SET state='committed',seq=?,reason=NULL WHERE requestId=?",
  );
  const occupied = db.prepare('SELECT 1 FROM intake WHERE requestId=? OR ref=?');
  function enqueue(x: Intent) {
    const prior = read.get(x.requestId);
    if (prior) {
      if (prior.ref !== x.ref || prior.units !== x.units) throw new Problem(409, 'request_id_reused');
      return prior;
    }
    if (
      occupied.get(x.requestId, x.ref) ||
      db
        .prepare('SELECT 1 FROM receipts WHERE requestId=? OR (ref=? AND action=?)')
        .get(x.requestId, x.ref, action)
    )
      throw new Problem(409, 'already_recorded');
    const u = usage.get();
    if (!u || Number(u.n) >= pendingLimit || Number(u.total) + x.units > ceiling.total)
      throw new Problem(429, 'intake_full');
    const now = Date.now();
    next.run(x.requestId, x.ref, x.units, now, now);
    return read.get(x.requestId);
  }
  async function deliver(row: Record<string, unknown>, checkOnly = false) {
    const { requestId, ref, units } = intent.parse({
      requestId: row.requestId,
      ref: row.ref,
      units: row.units,
    });
    const now = Date.now();
    if (!checkOnly && (now < Number(row.received) || now - Number(row.received) >= pendingMs)) {
      review.run('expired', requestId);
      return;
    }
    const result = await call(
      c,
      'gateway',
      'client',
      checkOnly ? '/v1/confirmations' : '/v1/operations',
      { scope: name, action, requestId, ref, units },
    ).catch(() => null);
    if (!result || result.status >= 500) {
      if (checkOnly) throw new Problem(503, 'confirmation_unavailable');
      later.run(Date.now() + Math.min(30000, 500 * 2 ** Math.min(6, Number(row.attempts))), requestId);
      return;
    }
    const receipt = ack.safeParse(result.data);
    if (result.status !== 200 || !receipt.success) {
      if (checkOnly) throw new Problem(409, 'unconfirmed');
      review.run(result.status === 200 ? 'unknown_response' : 'gateway_denial', requestId);
      return;
    }
    try {
      transaction(db, () => {
        save(requestId, receipt.data.seq, ref, action, units);
        confirmed.run(receipt.data.seq, requestId);
      });
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      if (checkOnly) throw error;
      review.run('receipt_conflict', requestId);
    }
  }
  app.post('/v1/intake', async (req, res) => {
    authorize(req, { client: token }, 'client');
    const x = intent.parse(req.body);
    if (x.units > ceiling.single || !operation.safeParse({ scope: name, action, ...x }).success)
      throw new Problem(422, 'outside_intake_limit');
    const status = transaction(db, () => enqueue(x));
    return res
      .status(status?.state === 'committed' ? 200 : status?.state === 'pending' ? 202 : 409)
      .send(status);
  });
  app.get('/v1/intake/:requestId', async (req) => {
    authorize(req, { client: token }, 'client');
    const p = z.object({ requestId: key }).parse(req.params);
    const row = read.get(p.requestId);
    if (!row) throw new Problem(404, 'unknown_intake');
    return row;
  });
  app.post('/v1/intake/:requestId/confirm', async (req) => {
    authorize(req, { client: token }, 'client');
    z.strictObject({}).parse(req.body);
    const p = z.object({ requestId: key }).parse(req.params);
    const row = read.get(p.requestId);
    if (!row) throw new Problem(404, 'unknown_intake');
    if (row.state === 'pending') throw new Problem(409, 'pending');
    if (row.state === 'review') await deliver(row, true);
    return read.get(p.requestId);
  });
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (running) return;
    running = Promise.allSettled(due.all(Date.now()).map((x) => deliver(x)))
      .then((results) => {
        if (results.some((x) => x.status === 'rejected'))
          console.error('Outlet delivery requires attention');
      })
      .finally(() => {
        running = undefined;
      });
  }, c.interval);
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await running;
    db.close();
  });
  return { reserved: (requestId: string, ref?: string) => !!occupied.get(requestId, ref ?? null) };
}
