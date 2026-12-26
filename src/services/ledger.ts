import { z } from 'zod';
import { auditAccess, auditUpgrade } from '../audit.ts';
import { adjustment, type Config, key, receipt, scope, ticket } from '../contracts.ts';
import { database, transaction } from '../db.ts';
import { observations, observationUpgrade } from '../delivery-ledger.ts';
import { intent } from '../delivery-proof.ts';
import { authorize, Problem, server } from '../http.ts';

import { parcelLedger, scansUpgrade } from '../logistics/ledger.ts';
import { shipment } from '../logistics/proof.ts';
import { reservation } from '../reservation-proof.ts';
import { review } from '../review.ts';
import { awaitTimestamp, witness } from '../witness.ts';

// A counterparty posts its observation independently. The controller has no write capability.
export function ledger(c: Config) {
  const db = database(
    c.dir,
    'ledger',
    `CREATE TABLE statements(
    scope TEXT NOT NULL, ref TEXT NOT NULL, units INTEGER NOT NULL, PRIMARY KEY(scope,ref)
  ) STRICT;`,
    [
      `CREATE TABLE adjustments(
      ticket TEXT PRIMARY KEY, incidentId TEXT NOT NULL, scope TEXT NOT NULL, ref TEXT NOT NULL,
      originalUnits INTEGER NOT NULL, delta INTEGER NOT NULL, FOREIGN KEY(scope,ref) REFERENCES statements(scope,ref)
    ) STRICT;
    CREATE TRIGGER no_adjustment_delete BEFORE DELETE ON adjustments BEGIN SELECT RAISE(ABORT,'immutable'); END;
    CREATE TRIGGER no_adjustment_update BEFORE UPDATE ON adjustments BEGIN SELECT RAISE(ABORT,'immutable'); END;
  `,
      auditUpgrade,
      observationUpgrade,
      scansUpgrade,
    ],
  );
  const app = server(c.network ? 'ledger' : undefined);
  auditAccess(app, db);
  app.addHook('onClose', async () => db.close());
  const attest = witness(c, db);
  observations(app, db, c);
  parcelLedger(app, db, c);
  app.post('/v1/parcels/attestations', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const facts = shipment.parse(req.body);
    await awaitTimestamp(facts.issued);
    return transaction(db, () => attest(facts));
  });
  app.post('/v1/delivery-attestations', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const facts = intent.parse(req.body);
    await awaitTimestamp(facts.issued);
    return transaction(db, () => attest(facts));
  });
  app.post('/v1/reservation-attestations', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const facts = reservation.parse(req.body);
    await awaitTimestamp(facts.issued);
    return transaction(db, () => attest(facts));
  });
  app.post('/v1/attestations', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const facts = review.parse(req.body);
    // Reviews carry a deadline. Wait at most the existing small skew bound
    // before taking a lock, then recheck the original deadline in attest().
    await awaitTimestamp(facts.deadline - c.approvalMs);
    return transaction(db, () => attest(facts));
  });
  const lookup = db.prepare('SELECT * FROM statements WHERE scope=? AND ref=?');
  app.post('/v1/receipts', async (req) => {
    authorize(req, c.tokens, 'accounting');
    const r = receipt.parse(req.body);
    return transaction(db, () => {
      const before = lookup.get(r.scope, r.ref);
      if (before && before.units !== r.units) throw new Problem(409, 'immutable_receipt');
      if (!before) db.prepare('INSERT INTO statements VALUES(?,?,?)').run(r.scope, r.ref, r.units);
      return { replayed: !!before };
    });
  });
  app.get('/v1/records/:scope/:ref', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const p = z.object({ scope, ref: key }).parse(req.params);
    const r = lookup.get(p.scope, p.ref);
    if (!r) throw new Problem(404, 'missing_receipt');
    return r;
  });
  const load = db.prepare('SELECT * FROM adjustments WHERE ticket=?');
  app.post('/v1/adjustments', async (req) => {
    authorize(req, c.tokens, 'accounting');
    const a = adjustment.parse(req.body);
    return transaction(db, () => {
      const original = lookup.get(a.scope, a.ref);
      if (!original || original.units !== a.originalUnits)
        throw new Problem(409, 'original_receipt_changed');
      const existing = load.get(a.ticket);
      if (existing) {
        if (Object.entries(a).some(([k, v]) => existing[k] !== v))
          throw new Problem(409, 'ticket_reused');
        return { replayed: true };
      }
      db.prepare('INSERT INTO adjustments VALUES(?,?,?,?,?,?)').run(
        a.ticket,
        a.incidentId,
        a.scope,
        a.ref,
        a.originalUnits,
        a.delta,
      );
      return { replayed: false };
    });
  });
  app.get('/v1/adjustments/:ticket', async (req) => {
    authorize(req, c.tokens, 'receipt_reader');
    const t = z.object({ ticket }).parse(req.params);
    const entry = load.get(t.ticket);
    if (!entry) throw new Problem(404, 'missing_adjustment');
    return entry;
  });
  return app;
}
