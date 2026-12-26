import { z } from 'zod';
import type { Config } from '../contracts.ts';
import { key } from '../contracts.ts';
import { database } from '../db.ts';
import { authorize, call, Problem, server } from '../http.ts';

const sale = z.strictObject({
  requestId: key,
  ref: key,
  cents: z.number().int().positive().max(1_000_000_000),
});
const batch = z.strictObject({
  requestId: key,
  ref: key,
  rows: z.number().int().positive().max(1_000_000_000),
});

// The shop mirrors receipts. The gateway journal is the sole business commit point.
// A retry after response loss uses exactly the same key, even after a new hold.
export function shop(c: Config, frontToken: string) {
  const db = database(
    c.dir,
    'shop',
    `CREATE TABLE receipts(requestId TEXT PRIMARY KEY,seq INTEGER NOT NULL UNIQUE,ref TEXT NOT NULL,action TEXT NOT NULL,quantity INTEGER NOT NULL) STRICT;`,
  );
  const app = server(c.network ? 'shop' : undefined);
  app.addHook('onClose', async () => db.close());
  const save = db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?) ON CONFLICT(requestId) DO NOTHING');
  for (const action of ['checkout', 'export_members'] as const) {
    app.post(action === 'checkout' ? '/v1/sales' : '/v1/exports', async (req, res) => {
      authorize(req, { client: frontToken }, 'client');
      const input = action === 'checkout' ? sale.parse(req.body) : batch.parse(req.body);
      const { requestId, ref } = input;
      const effect = 'cents' in input ? { units: input.cents } : { quantity: input.rows };
      const r = await call(c, 'gateway', 'client', '/v1/operations', {
        scope: 'store-A17',
        ref,
        action,
        requestId,
        ...effect,
      }).catch(() => null);
      if (!r) throw new Problem(503, 'outcome_unknown');
      if ([400, 403, 409, 423].includes(r.status))
        return res.status(r.status).send({ error: 'operation_denied' });
      const ack = z
        .strictObject({ seq: z.number().int().positive(), replayed: z.boolean() })
        .safeParse(r.data);
      if (r.status !== 200 || !ack.success) throw new Problem(503, 'outcome_unknown');
      const n = 'cents' in input ? input.cents : input.rows;
      save.run(requestId, ack.data.seq, ref, action, n);
      if (
        !db
          .prepare(
            'SELECT 1 FROM receipts WHERE requestId=? AND seq=? AND ref=? AND action=? AND quantity=?',
          )
          .get(requestId, ack.data.seq, ref, action, n)
      )
        throw new Problem(409, 'receipt_conflict');
      return ack.data;
    });
  }
  return app;
}
