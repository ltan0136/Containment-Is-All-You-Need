import { timingSafeEqual } from 'node:crypto';
import fastify, { type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { identify } from './audit.ts';
import type { Config, Peer, Role, Tokens } from './contracts.ts';

export class Problem extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}
export function authorize(req: FastifyRequest, tokens: Tokens, ...permitted: Role[]) {
  const supplied = Buffer.from(req.headers.authorization ?? '');
  for (const role of permitted) {
    const token = tokens[role];
    if (!token) continue;
    const expected = Buffer.from(`Bearer ${token}`);
    if (supplied.length === expected.length && timingSafeEqual(supplied, expected)) {
      identify(req, role);
      return role;
    }
  }
  throw new Problem(req.headers.authorization ? 403 : 401, 'unauthorized');
}
export function server(service?: Peer | 'shop') {
  const app = fastify({
    bodyLimit: 16384,
    requestTimeout: 6000,
    connectionTimeout: 6000,
    keepAliveTimeout: 3000,
    logger: false,
  });
  app.addHook('onRequest', async (req, res) => {
    res
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .header(
        'content-security-policy',
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
      )
      .header('referrer-policy', 'no-referrer');
    const host = req.headers.host ?? '';
    if (!/^127\.0\.0\.1:\d+$/.test(host) && (!service || host !== `${service}:${req.socket.localPort}`))
      throw new Problem(400, 'invalid_host');
  });
  app.setErrorHandler((err, _req, res) => {
    if (err instanceof Problem) return res.status(err.status).send({ error: err.message });
    if (err instanceof ZodError) return res.status(400).send({ error: 'invalid_input' });
    if (
      err instanceof Error &&
      'statusCode' in err &&
      typeof err.statusCode === 'number' &&
      err.statusCode >= 400 &&
      err.statusCode < 500
    )
      return res.status(err.statusCode).send({ error: 'invalid_request' });
    console.error('unhandled request error', err instanceof Error ? err.name : 'unknown');
    return res.status(500).send({ error: 'internal_error' });
  });
  app.get('/healthz', async () => ({ ok: true }));
  return app;
}
export function origin(config: Pick<Config, 'network' | 'ports'>, peer: Peer) {
  return `http://${config.network === 'compose' ? peer : '127.0.0.1'}:${config.ports[peer]}`;
}
export async function call(
  config: Pick<Config, 'network' | 'ports' | 'tokens' | 'timeout'>,
  peer: Peer,
  role: Role,
  path: string,
  body?: unknown,
) {
  const token = config.tokens[role];
  if (!token) throw Error('Missing capability');
  const r = await fetch(origin(config, peer) + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(config.timeout),
    redirect: 'error',
  });
  const data: unknown = await r.json();
  return { status: r.status, data };
}
export function schedule(ms: number, tick: () => Promise<void>) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } catch (error) {
      console.error('background task failed', error instanceof Error ? error.name : 'unknown');
    } finally {
      running = false;
    }
  }, ms);
  return () => clearInterval(timer);
}
