import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { id, scope } from './contracts.ts';

const actors = new WeakMap<FastifyRequest, string>();
export function identify(req: FastifyRequest, actor: string) {
  actors.set(req, actor);
}
const fields = z.object({
  id: id.optional(),
  scope: scope.optional(),
  principal: z
    .string()
    .regex(/^[a-z][a-z0-9-]{2,47}$/)
    .optional(),
});
export const auditUpgrade = `
CREATE TABLE access_log(seq INTEGER PRIMARY KEY,at INTEGER NOT NULL,actor TEXT NOT NULL,method TEXT NOT NULL,
 route TEXT NOT NULL,status INTEGER NOT NULL,scope TEXT,subject TEXT) STRICT;
CREATE TRIGGER no_access_update BEFORE UPDATE ON access_log BEGIN SELECT RAISE(ABORT,'append-only'); END;
CREATE TRIGGER no_access_delete BEFORE DELETE ON access_log BEGIN SELECT RAISE(ABORT,'append-only'); END;`;

export function auditAccess(app: FastifyInstance, db: DatabaseSync) {
  const append = db.prepare(
    'INSERT INTO access_log(at,actor,method,route,status,scope,subject) VALUES (?,?,?,?,?,?,?)',
  );
  app.addHook('onResponse', async (req, res) => {
    const path = req.routeOptions.url;
    if (!path || (!path.startsWith('/v1/') && path !== '/metrics')) return;
    // Suppress successful idle polling. Never store literal URLs, bearer strings, payloads or free text.
    if (res.statusCode === 200 && req.method === 'GET' && path === '/v1/journal') return;
    const body = req.body as
      | {
          target?: unknown;
          intent?: { job?: unknown };
          job?: unknown;
          source?: unknown;
          manifest?: unknown;
          withdrawal?: unknown;
        }
      | undefined;
    const p = fields.safeParse(req.params).data;
    const b = fields.safeParse(body?.target ?? body).data;
    const booked = path.startsWith('/v1/reservations') || path === '/v1/reservation-attestations';
    const delivery = path.startsWith('/v1/delivery') || path.startsWith('/v1/parcels');
    const target =
      booked || delivery
        ? fields.safeParse(
            body?.intent?.job ?? body?.job ?? body?.source ?? body?.withdrawal ?? body?.manifest,
          ).data
        : undefined;
    const reservationId = booked ? fields.safeParse(body?.intent).data?.id : undefined;
    const role = actors.get(req) ?? 'unverified';
    const subject =
      role === 'registrar' ? (p?.principal ?? b?.principal) : (p?.id ?? b?.id ?? reservationId);
    append.run(
      Date.now(),
      role,
      req.method,
      path,
      res.statusCode,
      p?.scope ?? b?.scope ?? target?.scope ?? null,
      subject ?? null,
    );
  });
}
