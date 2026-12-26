import { sign } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Config, id } from '../contracts.ts';
import { transaction } from '../db.ts';
import { authorize, Problem } from '../http.ts';
import { witnessKey } from '../witness.ts';
import { custodyStatement, observed, packingList, scan, stage } from './proof.ts';

export const scansUpgrade = `
CREATE TABLE parcel_scans(
 tracking TEXT NOT NULL,stage TEXT NOT NULL CHECK(stage IN('pickup','delivery')),
 manifestHash TEXT NOT NULL, at INTEGER NOT NULL,PRIMARY KEY(tracking,stage)
) STRICT;
CREATE TRIGGER no_scan_delete BEFORE DELETE ON parcel_scans BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER no_scan_update BEFORE UPDATE ON parcel_scans BEGIN SELECT RAISE(ABORT,'immutable'); END;
`;

export function parcelLedger(app: FastifyInstance, db: DatabaseSync, c: Config) {
  const key = witnessKey(c);
  const read = db.prepare(
    'SELECT tracking,stage,manifestHash FROM parcel_scans WHERE tracking=? AND stage=?',
  );
  // Keep the physical observations independent of both the accounting writer and the sender.
  // Preserve a contradictory final observation for gateway reconciliation.
  app.post('/v1/parcels/scans', async (req) => {
    const actor = authorize(req, c.tokens, 'courier', 'recipient');
    const item = scan.parse(req.body);
    if ((item.stage === 'pickup') !== (actor === 'courier')) throw new Problem(403, 'wrong_scan_role');
    const hash = packingList(item.manifest);
    return transaction(db, () => {
      const prior = read.get(item.tracking, item.stage);
      if (prior && prior.manifestHash !== hash) throw new Problem(409, 'immutable_scan');
      if (item.stage === 'delivery' && !read.get(item.tracking, 'pickup'))
        throw new Problem(409, 'pickup_required');
      if (!prior)
        db.prepare('INSERT INTO parcel_scans VALUES(?,?,?,?)').run(
          item.tracking,
          item.stage,
          hash,
          Date.now(),
        );
      return { stage: item.stage, replayed: !!prior };
    });
  });
  app.get('/v1/parcels/scans/:tracking/:stage', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const p = z.object({ tracking: id, stage }).parse(req.params);
    const row = read.get(p.tracking, p.stage);
    if (!row) throw new Problem(404, 'missing_scan');
    const result = observed.parse(row);
    return {
      observed: result,
      signature: sign(null, custodyStatement(result), key).toString('base64url'),
    };
  });
}
