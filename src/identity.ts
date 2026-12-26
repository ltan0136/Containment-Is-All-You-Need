import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { identify } from './audit.ts';
import { type Config, scope } from './contracts.ts';
import { authorize, Problem } from './http.ts';

export const principal = z.string().regex(/^[a-z][a-z0-9-]{2,47}$/);
const grant = z.strictObject({
  principal,
  scope,
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  expires: z.number().int().positive(),
});
export const identityUpgrade = `
CREATE TABLE clients(principal TEXT PRIMARY KEY,scope TEXT NOT NULL,digest TEXT UNIQUE NOT NULL,
 expires INTEGER NOT NULL,created INTEGER NOT NULL,revoked INTEGER) STRICT;`;
export const fingerprint = (token: string) => createHash('sha256').update(token).digest('hex');
export function identities(app: FastifyInstance, db: DatabaseSync, c: Config) {
  const lookup = db.prepare('SELECT principal,scope,expires,revoked FROM clients WHERE digest=?');
  app.post('/v1/clients', async (req) => {
    authorize(req, c.tokens, 'registrar');
    const g = grant.parse(req.body);
    const now = Date.now();
    if (g.expires <= now || g.expires > now + 86400000) throw new Problem(422, 'invalid_lifetime');
    if (Object.values(c.tokens).some((t) => fingerprint(t) === g.digest))
      throw new Problem(409, 'reserved_identity');
    const r = db
      .prepare('INSERT INTO clients VALUES(?,?,?,?,?,NULL) ON CONFLICT DO NOTHING')
      .run(g.principal, g.scope, g.digest, g.expires, now);
    if (!r.changes) throw new Problem(409, 'identity_exists');
    return { principal: g.principal, scope: g.scope, expires: g.expires };
  });
  app.get('/v1/clients/:principal', async (req) => {
    authorize(req, c.tokens, 'registrar');
    const p = z.object({ principal }).parse(req.params);
    const row = db
      .prepare('SELECT principal,scope,expires,created,revoked FROM clients WHERE principal=?')
      .get(p.principal);
    if (!row) throw new Problem(404, 'unknown_identity');
    return row;
  });
  app.post('/v1/clients/:principal/revoke', async (req) => {
    authorize(req, c.tokens, 'registrar');
    const p = z.object({ principal }).parse(req.params);
    z.strictObject({}).parse(req.body);
    const r = db
      .prepare('UPDATE clients SET revoked=coalesce(revoked,?) WHERE principal=?')
      .run(Date.now(), p.principal);
    if (!r.changes) throw new Problem(404, 'unknown_identity');
    return { revoked: true };
  });
  return (req: FastifyRequest, requested: unknown) => {
    const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
    const actor = m && lookup.get(fingerprint(m[1]));
    if (!actor) {
      authorize(req, c.tokens, 'client');
      return;
    }
    identify(req, `client/${actor.principal}`);
    if (actor.scope !== requested || actor.revoked !== null || Number(actor.expires) <= Date.now())
      throw new Problem(403, 'client_not_authorized');
    return String(actor.principal);
  };
}
