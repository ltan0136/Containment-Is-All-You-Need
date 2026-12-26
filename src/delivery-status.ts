import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Config, key, type Scope } from './contracts.ts';
import { transaction } from './db.ts';
import { type Delivery, deliveryScope, intent } from './delivery-proof.ts';
import { authenticReceipt, confirmation, type Summary } from './delivery-receipt.ts';
import { authorize, Problem } from './http.ts';

export const settlementUpgrade = `
CREATE TABLE delivery_status(
 seq INTEGER PRIMARY KEY REFERENCES deliveries(seq),dispatchId TEXT UNIQUE NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('awaiting','partial','confirmed','conflict')),
 proof TEXT
) STRICT;
INSERT INTO delivery_status SELECT seq,lower(hex(randomblob(16))),'awaiting',NULL FROM deliveries;
CREATE TRIGGER awaiting_delivery AFTER INSERT ON deliveries BEGIN
 INSERT INTO delivery_status VALUES (NEW.seq,lower(hex(randomblob(16))),'awaiting',NULL);
END;
`;

// A cumulative observation is definitive only at a matching final step. The
// ledger forbids subtraction, replacement and changes to a finalized record.
type DeliveryTarget = Pick<Delivery, 'revision' | 'content' | 'size' | 'audience'> & {
  job: Pick<Delivery['job'], 'scope' | 'ref' | 'requestId'>;
};
export function resultOf(job: DeliveryTarget, r: Summary) {
  if (
    r.scope !== job.job.scope ||
    r.ref !== job.job.ref ||
    r.requestId !== job.job.requestId ||
    r.content !== job.content ||
    r.revision !== job.revision ||
    r.observed > job.size ||
    (r.observed === job.size && r.audience !== job.audience) ||
    (r.final && r.observed !== job.size)
  )
    return 'conflict';
  return r.final ? 'confirmed' : 'partial';
}
export function deliveryCounts(db: DatabaseSync) {
  const counts = db.prepare(`SELECT
 count(*) FILTER(WHERE s.status='awaiting' OR s.status IS NULL) AS awaiting,
 count(*) FILTER(WHERE s.status='partial') AS partial,
 count(*) FILTER(WHERE s.status='confirmed') AS confirmed,
 count(*) FILTER(WHERE s.status='conflict') AS conflict
 FROM deliveries AS d LEFT JOIN delivery_status AS s USING(seq) WHERE d.scope=?`);
  return (name: Scope) => {
    const r = counts.get(name);
    if (!r) throw Error('Missing delivery status');
    return {
      awaiting: Number(r.awaiting),
      partial: Number(r.partial),
      confirmed: Number(r.confirmed),
      conflict: Number(r.conflict),
    };
  };
}
export function settle(app: FastifyInstance, db: DatabaseSync, c: Config) {
  const counts = deliveryCounts(db);
  const status = db.prepare('SELECT dispatchId,status FROM delivery_status WHERE seq=?');
  const lookup = db.prepare(
    'SELECT * FROM delivery_status JOIN deliveries USING(seq) WHERE dispatchId=?',
  );
  const update = db.prepare('UPDATE delivery_status SET status=?,proof=? WHERE seq=?');
  function read(seq: number) {
    const row = status.get(seq);
    if (!row) throw new Problem(409, 'missing_delivery_status');
    return { dispatchId: row.dispatchId, status: row.status };
  }
  function ready(name: Scope) {
    const r = counts(name);
    if (r.conflict) throw new Problem(423, 'delivery_conflict');
    if (r.awaiting || r.partial) throw new Problem(423, 'awaiting_confirmation');
  }
  app.post('/v1/delivery/status', async (req) => {
    authorize(req, c.tokens, 'inspector');
    const { scope, requestId } = z
      .strictObject({ scope: deliveryScope, requestId: key })
      .parse(req.body);
    const row = db
      .prepare('SELECT seq FROM deliveries WHERE scope=? AND requestId=?')
      .get(scope, requestId);
    if (!row) throw new Problem(404, 'missing_delivery');
    return read(Number(row.seq));
  });
  app.post('/v1/delivery/confirm', async (req) => {
    authorize(req, c.tokens, 'registrar');
    const data = confirmation.parse(req.body);
    if (!authenticReceipt(c, data)) throw new Problem(403, 'unverified_receipt');
    const r = data.summary;
    return transaction(db, () => {
      const row = lookup.get(r.dispatchId);
      if (!row) throw new Problem(404, 'missing_delivery');
      const proof = JSON.stringify(data);
      if (row.proof === proof) return { status: row.status, replayed: true };
      if (row.proof !== null) {
        const prior = confirmation.parse(JSON.parse(String(row.proof))).summary;
        if (row.status !== 'partial' || r.step <= prior.step || r.observed < prior.observed)
          throw new Problem(409, 'retired_receipt');
      }
      const next = resultOf(intent.parse(JSON.parse(String(row.intent))), r);
      update.run(next, proof, row.seq);
      return { status: next, replayed: false };
    });
  });
  return { read, ready, counts };
}
