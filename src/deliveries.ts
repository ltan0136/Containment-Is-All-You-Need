import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config, Operation, Scope } from './contracts.ts';
import { transaction } from './db.ts';
import {
  approvedDelivery,
  audienceHash,
  type Delivery,
  deliveryScope,
  intent,
  intentMs,
  optOut,
  ownerSigned,
  preparation,
  selection,
  source,
  sourceMs,
  sourceUpdate,
} from './delivery-proof.ts';
import { settle } from './delivery-status.ts';
import { authorize, Problem } from './http.ts';
import { fingerprint, type identities } from './identity.ts';
import { authorizations } from './reservation-proof.ts';
import { safetyReader } from './safety.ts';
import { attestation, awaitIssuance, witnessed } from './witness.ts';

export const deliveryUpgrade = `
CREATE TABLE delivery_scopes(scope TEXT PRIMARY KEY,afterSeq INTEGER NOT NULL CHECK(afterSeq>=0)) STRICT;
CREATE TABLE delivery_sources(
 scope TEXT NOT NULL REFERENCES delivery_scopes(scope),ref TEXT NOT NULL,revision INTEGER NOT NULL,
 document TEXT NOT NULL,PRIMARY KEY(scope,ref)
) STRICT;
CREATE TABLE withdrawals(
 scope TEXT NOT NULL REFERENCES delivery_scopes(scope),recipient TEXT NOT NULL,
 at INTEGER NOT NULL,PRIMARY KEY(scope,recipient)
) STRICT;
CREATE TABLE deliveries(
 seq INTEGER PRIMARY KEY REFERENCES operations(seq),scope TEXT NOT NULL REFERENCES delivery_scopes(scope),
 ref TEXT NOT NULL,requestId TEXT NOT NULL,principal TEXT NOT NULL REFERENCES clients(principal),
 proofHash TEXT NOT NULL,intent TEXT NOT NULL,
 UNIQUE(scope,ref),UNIQUE(scope,requestId)
) STRICT;
`;

const evaluation = z.strictObject({ intent, selection });
export const dispatch = evaluation.extend({ signatures: authorizations, witness: attestation });

type Apply = (job: Operation, actor: string, size: number) => { seq: unknown; replayed: boolean };
export function deliveries(
  app: FastifyInstance,
  db: DatabaseSync,
  c: Config,
  client: ReturnType<typeof identities>,
  apply: Apply,
) {
  const evidence = settle(app, db, c);
  const enroll = db.prepare(
    'INSERT INTO delivery_scopes VALUES(?,(SELECT coalesce(max(seq),0) FROM operations)) ON CONFLICT DO NOTHING',
  );
  transaction(db, () => {
    for (const name of c.delivery ?? []) enroll.run(deliveryScope.parse(name));
  });
  const enabled = db.prepare('SELECT 1 FROM delivery_scopes WHERE scope=?');
  const protectedScope = (name: Scope) => Boolean(enabled.get(name));
  function requireDelivery(name: Scope) {
    if (!protectedScope(name)) throw new Problem(403, 'delivery_disabled');
  }
  const anchor = db.prepare(
    'SELECT units FROM operations WHERE scope=? AND ref=? AND units IS NOT NULL',
  );
  const current = db.prepare('SELECT document,revision FROM delivery_sources WHERE scope=? AND ref=?');
  const optedOut = db.prepare('SELECT 1 FROM withdrawals WHERE scope=? AND recipient=?');
  const sent = db.prepare('SELECT 1 FROM operations WHERE scope=? AND ref=? AND units IS NULL');
  const existing = db.prepare('SELECT seq,proofHash FROM deliveries WHERE scope=? AND requestId=?');
  const identity = db.prepare(
    'SELECT expires FROM clients WHERE principal=? AND scope=? AND revoked IS NULL',
  );
  const state = safetyReader(db);
  const holds = db.prepare(
    'SELECT count(*) AS n,count(*) FILTER(WHERE released=0) AS active FROM holds WHERE scope=?',
  );

  // The registrar transports owner directives. It cannot sign them or authorize a job.
  // Withdrawals remain available during a hold or takeover.
  app.post('/v1/delivery/sources', async (req) => {
    authorize(req, c.tokens, 'registrar');
    const { source: s, signature } = sourceUpdate.parse(req.body);
    requireDelivery(s.scope);
    if (!ownerSigned(c, s, signature)) throw new Problem(403, 'unverified_directive');
    return transaction(db, () => {
      const prior = current.get(s.scope, s.ref);
      const document = JSON.stringify(s);
      if (prior?.document === document) return { revision: s.revision, replayed: true };
      const now = Date.now();
      if (s.expires <= now || s.expires > now + sourceMs)
        throw new Problem(409, 'invalid_source_lifetime');
      if (s.revision !== Number(prior?.revision ?? 0) + 1)
        throw new Problem(409, 'wrong_source_revision');
      const row = anchor.get(s.scope, s.ref);
      if (!row) throw new Problem(409, 'missing_reference');
      if (sent.get(s.scope, s.ref)) throw new Problem(409, 'already_distributed');
      if (s.recipients.length > Number(row.units)) throw new Problem(409, 'audience_over_anchor');
      db.prepare(
        'INSERT INTO delivery_sources VALUES(?,?,?,?) ON CONFLICT(scope,ref) DO UPDATE SET document=excluded.document,revision=excluded.revision',
      ).run(s.scope, s.ref, s.revision, document);
      return { revision: s.revision, replayed: false };
    });
  });
  app.post('/v1/delivery/withdrawals', async (req) => {
    authorize(req, c.tokens, 'registrar');
    const { withdrawal: w, signature } = optOut.parse(req.body);
    requireDelivery(w.scope);
    if (!ownerSigned(c, w, signature)) throw new Problem(403, 'unverified_directive');
    const result = db
      .prepare('INSERT INTO withdrawals VALUES(?,?,?) ON CONFLICT DO NOTHING')
      .run(w.scope, w.recipient, Date.now());
    return { withdrawn: true, replayed: !result.changes };
  });

  function terms(
    input: z.infer<typeof preparation>,
    actor: string,
    issued: number,
    now: number,
  ): Delivery {
    const {
      job,
      selection: { payload, recipients },
    } = input;
    const { scope: name, ref, requestId } = job;
    requireDelivery(name);
    const safety = state(name);
    if (safety.manual) throw new Problem(423, 'manual_takeover');
    const restrictions = holds.get(name);
    if (restrictions?.active !== 0) throw new Problem(423, 'scoped_hold');
    if (sent.get(name, ref)) throw new Problem(409, 'already_distributed');
    evidence.ready(name);
    if (db.prepare('SELECT 1 FROM operations WHERE scope=? AND requestId=?').get(name, requestId))
      throw new Problem(409, 'request_id_reused');
    const record = current.get(name, ref);
    if (!record) throw new Problem(409, 'missing_source');
    const approved = source.parse(JSON.parse(String(record.document)));
    const expires = Math.min(approved.expires, issued + intentMs);
    if (issued > now || expires <= now) throw new Problem(409, 'stale_delivery');
    const person = identity.get(actor, name);
    if (!person || Number(person.expires) < expires) throw new Problem(403, 'identity_too_short');
    if (fingerprint(payload) !== approved.content) throw new Problem(409, 'content_changed');
    const allowed = new Set(approved.recipients);
    if (recipients.some((r) => !allowed.has(r) || optedOut.get(name, r)))
      throw new Problem(409, 'recipient_not_authorized');
    const row = anchor.get(name, ref);
    if (!row) throw new Problem(409, 'missing_reference');
    return intent.parse({
      job,
      principal: actor,
      units: Number(row.units),
      revision: approved.revision,
      content: approved.content,
      audience: audienceHash(recipients),
      size: recipients.length,
      issued,
      expires,
      holdCount: restrictions.n,
      generation: safety.generation,
    });
  }
  function check(data: z.infer<typeof evaluation>, now: number) {
    const r = data.intent;
    const expected = terms({ job: r.job, selection: data.selection }, r.principal, r.issued, now);
    if (!isDeepStrictEqual(r, expected)) throw new Problem(409, 'delivery_changed');
  }
  app.post('/v1/delivery/prepare', async (req) => {
    const actor = client(req, (req.body as { job?: { scope?: unknown } } | null)?.job?.scope);
    if (!actor) throw new Problem(403, 'named_client_required');
    const input = preparation.parse(req.body);
    return transaction(db, () => {
      const now = Date.now();
      return terms(input, actor, now, now);
    });
  });
  app.post('/v1/delivery/check', async (req) => {
    authorize(req, c.tokens, 'inspector');
    const data = evaluation.parse(req.body);
    transaction(db, () => check(data, Date.now()));
    return { matched: true, requestId: data.intent.job.requestId };
  });
  app.post('/v1/delivery/commit', async (req) => {
    const name = (req.body as { intent?: { job?: { scope?: unknown } } } | null)?.intent?.job?.scope;
    if (!client(req, name)) throw new Problem(403, 'named_client_required');
    const data = dispatch.parse(req.body);
    const { intent: r, signatures, witness } = data;
    await awaitIssuance(witness);
    return transaction(db, () => {
      // Re-read the credential under the write lock after any clock wait.
      const actor = client(req, r.job.scope);
      if (!actor || actor !== r.principal) throw new Problem(403, 'named_client_required');
      const { scope, ref, requestId } = r.job;
      const proofHash = fingerprint(JSON.stringify(data));
      const prior = existing.get(scope, requestId);
      if (prior) {
        if (prior.proofHash !== proofHash) throw new Problem(409, 'request_id_reused');
        return { seq: prior.seq, replayed: true, ...evidence.read(Number(prior.seq)) };
      }
      const now = Date.now();
      check(data, now);
      if (!approvedDelivery(c, r, signatures) || !witnessed(c, r, witness, now))
        throw new Problem(403, 'unverified_delivery');
      const result = apply(r.job, actor, r.size);
      if (result.replayed || typeof result.seq !== 'number')
        throw new Problem(409, 'request_id_reused');
      db.prepare('INSERT INTO deliveries VALUES(?,?,?,?,?,?,?)').run(
        result.seq,
        scope,
        ref,
        requestId,
        actor,
        proofHash,
        JSON.stringify(r),
      );
      return { ...result, ...evidence.read(result.seq) };
    });
  });
  return { protectedScope, counts: evidence.counts };
}
