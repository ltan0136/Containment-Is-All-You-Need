import { z } from 'zod';
import { outletReader, queueIndex } from '../continuity.ts';
import type { Config, Scope } from '../contracts.ts';
import { key } from '../contracts.ts';
import { database } from '../db.ts';
import { authorize, call, Problem, server } from '../http.ts';
import { ack, intake, intakeUpgrade, receipts } from '../intake.ts';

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
export function shop(c: Config, frontToken: string, name: Scope = 'store-A17', reader?: string) {
  if (
    reader !== undefined &&
    (!/^[a-f0-9]{64}$/.test(reader) || reader === frontToken || reader === c.tokens.client)
  )
    throw Error('Invalid outlet reader');
  const db = database(
    c.dir,
    'shop',
    `CREATE TABLE receipts(requestId TEXT PRIMARY KEY,seq INTEGER NOT NULL UNIQUE,ref TEXT NOT NULL,action TEXT NOT NULL,quantity INTEGER NOT NULL) STRICT;`,
    [intakeUpgrade, queueIndex],
  );
  const app = server(c.network ? 'shop' : undefined);
  let pending: ReturnType<typeof intake>;
  try {
    pending = intake(app, db, c, frontToken, name);
  } catch (error) {
    db.close();
    throw error;
  }
  if (reader) {
    const evidence = outletReader(db, name);
    app.get('/v1/continuity', async (req) => {
      authorize(req, { continuity: reader }, 'continuity');
      return evidence(Date.now());
    });
  }
  if (name !== 'store-A17') return app;
  const save = receipts(db);
  for (const action of ['checkout', 'export_members'] as const) {
    app.post(action === 'checkout' ? '/v1/sales' : '/v1/exports', async (req, res) => {
      authorize(req, { client: frontToken }, 'client');
      const input = action === 'checkout' ? sale.parse(req.body) : batch.parse(req.body);
      const { requestId, ref } = input;
      if (pending.reserved(requestId, action === 'checkout' ? ref : undefined))
        throw new Problem(409, 'intake_reserved');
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
      const result = ack.safeParse(r.data);
      if (r.status !== 200 || !result.success) throw new Problem(503, 'outcome_unknown');
      save(requestId, result.data.seq, ref, action, 'cents' in input ? input.cents : input.rows);
      return result.data;
    });
  }
  return app;
}
