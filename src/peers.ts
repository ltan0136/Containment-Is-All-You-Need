import { createPublicKey, type KeyObject, randomUUID, sign, verify } from 'node:crypto';
import { z } from 'zod';
import { step, type Transport } from './analysis/agent.ts';
import { type Observation, observation } from './analysis/features.ts';
import { id, type Scope, scopes } from './contracts.ts';
import { Problem, server } from './http.ts';
import { eligible } from './leases.ts';
import { signature } from './review.ts';

const challenge = z.strictObject({
  id,
  at: z.number().int().positive(),
  action: z.enum(['export_members', 'batch_refund', 'broadcast', 'export_report', 'dispatch_parcels']),
});
const query = z.strictObject({ challenge, proof: signature });
const response = z.strictObject({ pressure: z.boolean(), proof: signature });
type Challenge = z.infer<typeof challenge>;
const request = (p: Challenge) =>
  Buffer.from(JSON.stringify(['containment/ask/v1', challenge.parse(p)]));
const report = (p: Challenge, pressure: boolean) =>
  Buffer.from(JSON.stringify(['containment/pressure/v1', challenge.parse(p), pressure]));

function publicId(key: KeyObject) {
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected site signing key');
  const pub = key.type === 'private' ? createPublicKey(key) : key;
  return pub.export({ type: 'spki', format: 'der' }).toString('base64url');
}

export function reporter(
  scope: Scope,
  local: KeyObject,
  reader: KeyObject,
  read: () => Promise<Observation>,
) {
  if (local.type !== 'private' || reader.type !== 'public' || publicId(local) === publicId(reader))
    throw Error('Separate site identities required');
  const app = server();
  app.post('/v1/pressure', async (req) => {
    const { challenge: p, proof } = query.parse(req.body);
    if (
      p.action !== scopes[scope].risk ||
      Math.abs(Date.now() - p.at) > 3000 ||
      !verify(null, request(p), reader, Buffer.from(proof, 'base64url'))
    )
      throw new Problem(403, 'invalid_peer');
    const snapshot = await read().catch(() => null);
    if (!snapshot) throw new Problem(503, 'missing_observation');
    const pressure = eligible(observation.parse(snapshot));
    return { pressure, proof: sign(null, report(p, pressure), local).toString('base64url') };
  });
  return app;
}

export type Peer = { port: number; key: KeyObject };
type Finding = 'pressure' | 'quiet' | 'invalid' | 'unavailable';
async function poll(peer: Peer, body: z.infer<typeof query>): Promise<Finding> {
  try {
    const r = await fetch(`http://127.0.0.1:${peer.port}/v1/pressure`, {
      redirect: 'error',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(1200),
      body: JSON.stringify(body),
    });
    if (!r.ok || !r.body) {
      await r.body?.cancel();
      return 'unavailable';
    }
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 1024) {
        await reader.cancel();
        return 'invalid';
      }
      chunks.push(value);
    }
    const parsed = response.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (
      !parsed.success ||
      !verify(
        null,
        report(body.challenge, parsed.data.pressure),
        peer.key,
        Buffer.from(parsed.data.proof, 'base64url'),
      )
    )
      return 'invalid';
    return parsed.data.pressure ? 'pressure' : 'quiet';
  } catch {
    return 'unavailable';
  }
}

// A remote key never authorizes a local write. The existing opt-in validator bounds the sole proposal.
export async function corroborate(scope: Scope, local: KeyObject, peers: Peer[], channel: Transport) {
  if (
    local.type !== 'private' ||
    peers.length !== 2 ||
    peers.some(
      (p) => p.key.type !== 'public' || !Number.isInteger(p.port) || p.port < 1 || p.port > 65535,
    ) ||
    peers[0].port === peers[1].port ||
    new Set([publicId(local), ...peers.map((p) => publicId(p.key))]).size !== 3
  )
    throw Error('Expected two distinct enrolled neighbors');
  const started = performance.now();
  const p = { id: randomUUID(), at: Date.now(), action: scopes[scope].risk };
  const body = { challenge: p, proof: sign(null, request(p), local).toString('base64url') };
  const observations = await Promise.all(peers.map((peer) => poll(peer, body)));
  if (!observations.every((x) => x === 'pressure') || performance.now() - started >= 2000)
    return { observations, decision: 'abstain', submitted: false };
  const result = await step(scope, channel, async (s) =>
    eligible(s) && performance.now() - started < 2000 ? 'limit' : 'abstain',
  );
  return { ...result, observations };
}
