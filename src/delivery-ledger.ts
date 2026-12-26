import { sign } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from './contracts.ts';
import { transaction } from './db.ts';
import { audienceHash } from './delivery-proof.ts';
import { dispatchId, observation, receiptStatement, summary } from './delivery-receipt.ts';
import { authorize, Problem } from './http.ts';
import { witnessKey } from './witness.ts';

export const observationUpgrade = `
CREATE TABLE delivery_observations(
 dispatchId TEXT NOT NULL,step INTEGER NOT NULL,document TEXT NOT NULL,
 PRIMARY KEY(dispatchId,step)
) STRICT;
CREATE TRIGGER no_observation_delete BEFORE DELETE ON delivery_observations BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER no_observation_update BEFORE UPDATE ON delivery_observations BEGIN SELECT RAISE(ABORT,'immutable'); END;
`;
export function observations(app: FastifyInstance, db: DatabaseSync, c: Config) {
  const key = witnessKey(c);
  const latest = db.prepare(
    'SELECT document FROM delivery_observations WHERE dispatchId=? ORDER BY step DESC LIMIT 1',
  );
  const exists = db.prepare('SELECT document FROM delivery_observations WHERE dispatchId=? AND step=?');
  const add = db.prepare('INSERT INTO delivery_observations VALUES(?,?,?)');
  const record = db.prepare('SELECT 1 FROM statements WHERE scope=? AND ref=?');
  // Accounting reports cumulative, independently observed deliveries. It may record
  // mismatches. It cannot remove an observation to make a later snapshot agree.
  app.post('/v1/delivery/observations', async (req) => {
    authorize(req, c.tokens, 'accounting');
    const r = observation.parse(req.body);
    return transaction(db, () => {
      const doc = JSON.stringify(r);
      const prior = exists.get(r.dispatchId, r.step);
      if (prior) {
        if (prior.document !== doc) throw new Problem(409, 'immutable_observation');
        return { step: r.step, replayed: true };
      }
      if (!record.get(r.scope, r.ref)) throw new Problem(409, 'missing_receipt');
      const last = latest.get(r.dispatchId);
      if (last) {
        const old = observation.parse(JSON.parse(String(last.document)));
        if (
          old.final ||
          r.step !== old.step + 1 ||
          old.scope !== r.scope ||
          old.ref !== r.ref ||
          old.requestId !== r.requestId ||
          old.content !== r.content ||
          old.revision !== r.revision ||
          old.recipients.some((h) => !r.recipients.includes(h)) ||
          (!r.final && r.recipients.length === old.recipients.length)
        )
          throw new Problem(409, 'observation_conflict');
      } else if (r.step !== 1 || (!r.final && !r.recipients.length))
        throw new Problem(409, 'observation_order');
      add.run(r.dispatchId, r.step, doc);
      return { step: r.step, replayed: false };
    });
  });
  app.get('/v1/delivery/receipts/:dispatchId', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const id = z.object({ dispatchId }).parse(req.params).dispatchId;
    const row = latest.get(id);
    if (!row) throw new Problem(404, 'missing_observation');
    const { recipients, ...fields } = observation.parse(JSON.parse(String(row.document)));
    const s = summary.parse({
      ...fields,
      observed: recipients.length,
      audience: audienceHash(recipients),
    });
    return { summary: s, signature: sign(null, receiptStatement(s), key).toString('base64url') };
  });
}
