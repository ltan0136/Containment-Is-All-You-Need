import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { limits } from '../admission.ts';
import { type Config, depot, key, type Operation } from '../contracts.ts';
import { transaction } from '../db.ts';
import { authorize, Problem } from '../http.ts';
import { fingerprint, type identities } from '../identity.ts';
import { authorizations } from '../review.ts';
import { safetyReader } from '../safety.ts';
import { attestation, awaitIssuance, witnessed } from '../witness.ts';
import { stockReader } from './inventory.ts';
import {
  approvedShipment,
  custody,
  manifest,
  type Order,
  order,
  packingList,
  shipment,
  shippingMs,
  verifiedCustody,
} from './proof.ts';

export const inFlightLimit = limits.dispatch_parcels.single * 2;
const evaluation = z.strictObject({ intent: shipment, manifest });
const packet = evaluation.extend({ signatures: authorizations, witness: attestation });
type Apply = (job: Operation, actor: string, size: number) => { seq: unknown; replayed: boolean };

export function warehouse(
  app: FastifyInstance,
  db: DatabaseSync,
  c: Config,
  client: ReturnType<typeof identities>,
  apply: Apply,
) {
  const stock = stockReader(db);
  const state = safetyReader(db);
  const source = db.prepare(
    'SELECT units FROM operations WHERE scope=? AND ref=? AND units IS NOT NULL',
  );
  const identity = db.prepare(
    'SELECT expires FROM clients WHERE principal=? AND scope=? AND revoked IS NULL',
  );
  const restrictions = db.prepare(
    'SELECT count(*) AS n,count(*) FILTER(WHERE released=0) AS active FROM holds WHERE scope=?',
  );
  const used = db.prepare('SELECT 1 FROM operations WHERE scope=? AND requestId=?');
  const label = db.prepare('SELECT 1 FROM parcel_labels WHERE label=?');
  const prior = db.prepare(
    'SELECT proofHash,seq,tracking,status FROM shipments WHERE scope=? AND requestId=?',
  );
  const insert =
    db.prepare(`INSERT INTO shipments(seq,scope,ref,requestId,tracking,principal,status,carrier,destination,terms,proofHash)
 VALUES(?,?,?,?,?,?,'staged',?,?,?,?)`);
  const tag = db.prepare('INSERT INTO parcel_labels VALUES(?,?)');

  app.get('/v1/stock/:scope/:ref', async (req) => {
    const { scope, ref } = z.object({ scope: depot, ref: key }).parse(req.params);
    if (!client(req, scope)) throw new Problem(403, 'named_client_required');
    if (!source.get(scope, ref)) throw new Problem(404, 'unknown_lot');
    return stock(scope, ref);
  });

  function terms(input: Order, principal: string, issued: number, now: number) {
    const { job, manifest } = input;
    const { scope, ref, requestId, quantity } = job;
    const current = state(scope);
    if (current.manual) throw new Problem(423, 'manual_takeover');
    const active = restrictions.get(scope);
    if (active?.active !== 0) throw new Problem(423, 'scoped_hold');
    const expires = issued + shippingMs;
    if (issued > now || expires <= now) throw new Problem(409, 'expired_shipment');
    const actor = identity.get(principal, scope);
    if (!actor || Number(actor.expires) < expires) throw new Problem(403, 'identity_too_short');
    if (used.get(scope, requestId)) throw new Problem(409, 'request_id_reused');
    const row = source.get(scope, ref);
    if (!row) throw new Problem(409, 'missing_reference');
    const total = stock(scope);
    if (total.disputed) throw new Problem(423, 'custody_dispute');
    if (total.staged) throw new Problem(423, 'pickup_pending');
    if (total.transit + quantity > inFlightLimit) throw new Problem(423, 'in_flight_limit');
    const { onHand } = stock(scope, ref);
    if (quantity > onHand) throw new Problem(409, 'insufficient_stock');
    if (manifest.labels.some((l) => label.get(l))) throw new Problem(409, 'label_already_used');
    return shipment.parse({
      job,
      principal,
      units: Number(row.units),
      onHand,
      manifestHash: packingList(manifest),
      issued,
      expires,
      generation: current.generation,
      holdCount: active.n,
    });
  }
  function check(data: z.infer<typeof evaluation>, now: number) {
    const r = data.intent;
    const input = order.parse({ job: r.job, manifest: data.manifest });
    if (!isDeepStrictEqual(r, terms(input, r.principal, r.issued, now)))
      throw new Problem(409, 'shipment_changed');
  }
  app.post('/v1/parcels/prepare', async (req) => {
    const actor = client(req, (req.body as { job?: { scope?: unknown } } | null)?.job?.scope);
    if (!actor) throw new Problem(403, 'named_client_required');
    const input = order.parse(req.body);
    return transaction(db, () => {
      const now = Date.now();
      return terms(input, actor, now, now);
    });
  });
  app.post('/v1/parcels/check', async (req) => {
    authorize(req, c.tokens, 'inspector');
    const request = evaluation.parse(req.body);
    transaction(db, () => check(request, Date.now()));
    return { matched: true, requestId: request.intent.job.requestId };
  });
  app.post('/v1/parcels/dispatch', async (req) => {
    const name = (req.body as { intent?: { job?: { scope?: unknown } } } | null)?.intent?.job?.scope;
    if (!client(req, name)) throw new Problem(403, 'named_client_required');
    const input = packet.parse(req.body);
    const { intent: r, witness, signatures } = input;
    await awaitIssuance(witness);
    return transaction(db, () => {
      const { scope, ref, requestId, quantity } = r.job;
      const principal = client(req, scope);
      if (!principal || principal !== r.principal) throw new Problem(403, 'named_client_required');
      const proofHash = fingerprint(JSON.stringify(input));
      const previous = prior.get(scope, requestId);
      if (previous) {
        if (previous.proofHash !== proofHash) throw new Problem(409, 'request_id_reused');
        return {
          seq: previous.seq,
          tracking: previous.tracking,
          status: previous.status,
          replayed: true,
        };
      }
      const now = Date.now();
      check(input, now);
      if (!approvedShipment(c, r, signatures) || !witnessed(c, r, witness, now))
        throw new Problem(403, 'unverified_shipment');
      const result = apply(r.job, principal, quantity);
      if (result.replayed || typeof result.seq !== 'number')
        throw new Problem(409, 'request_id_reused');
      const tracking = randomUUID();
      insert.run(
        result.seq,
        scope,
        ref,
        requestId,
        tracking,
        principal,
        input.manifest.carrier,
        input.manifest.destination,
        JSON.stringify(r),
        proofHash,
      );
      for (const code of input.manifest.labels) tag.run(code, result.seq);
      return { ...result, tracking, status: 'staged' };
    });
  });

  // Inbound evidence can arrive during a freeze. It never issues a new shipment.
  app.post('/v1/parcels/reconcile', async (req) => {
    authorize(req, c.tokens, 'registrar');
    const data = custody.parse(req.body);
    if (!verifiedCustody(c, data)) throw new Problem(403, 'unverified_scan');
    const { tracking, stage, manifestHash } = data.observed;
    return transaction(db, () => {
      const row = db.prepare('SELECT * FROM shipments WHERE tracking=?').get(tracking);
      if (!row) throw new Problem(404, 'missing_shipment');
      const proof = JSON.stringify(data);
      if (row[stage] === proof) return { status: row.status, replayed: true };
      if (row.status !== (stage === 'pickup' ? 'staged' : 'transit'))
        throw new Problem(409, 'unexpected_scan');
      const planned = shipment.parse(JSON.parse(String(row.terms)));
      const next =
        planned.manifestHash !== manifestHash
          ? 'disputed'
          : stage === 'pickup'
            ? 'transit'
            : 'delivered';
      if (stage === 'pickup')
        db.prepare('UPDATE shipments SET status=?,pickup=? WHERE tracking=?').run(
          next,
          proof,
          tracking,
        );
      else
        db.prepare('UPDATE shipments SET status=?,delivery=? WHERE tracking=?').run(
          next,
          proof,
          tracking,
        );
      return { status: next, replayed: false };
    });
  });
  return stock;
}
