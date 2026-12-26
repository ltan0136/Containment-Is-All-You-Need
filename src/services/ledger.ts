import { z } from 'zod';
import { type Config, key, receipt, scope } from '../contracts.ts';
import { database, transaction } from '../db.ts';
import { authorize, Problem, server } from '../http.ts';

// A counterparty posts its observation independently. The controller has no write capability.
export function ledger(c: Config) {
  const db = database(
    c.dir,
    'ledger',
    `CREATE TABLE statements(
    scope TEXT NOT NULL, ref TEXT NOT NULL, units INTEGER NOT NULL, PRIMARY KEY(scope,ref)
  ) STRICT;`,
  );
  const app = server();
  app.addHook('onClose', async () => db.close());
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
  return app;
}
