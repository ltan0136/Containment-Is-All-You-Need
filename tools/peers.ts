import { createPrivateKey, createPublicKey } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Transport } from '../src/analysis/agent.ts';
import { observation } from '../src/analysis/features.ts';
import { scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { corroborate, reporter } from '../src/peers.ts';

import { enrollment } from '../src/reviewer-keys.ts';

const port = z.number().int().min(1).max(65535);
const base = z.strictObject({ scope, gateway: port });
const publicKey = z.string().max(512).startsWith('-----BEGIN PUBLIC KEY-----');
const peer = z.strictObject({ port, key: publicKey });
const settings = z.discriminatedUnion('mode', [
  base.extend({ mode: z.literal('report'), listen: z.union([z.literal(0), port]), reader: publicKey }),
  base.extend({ mode: z.literal('watch'), peers: z.tuple([peer, peer]) }),
]);
const dir = resolve(process.argv[2] ?? '.guard');
if (
  process.argv.length > 4 ||
  (process.argv.length === 4 && !['--once', '--init'].includes(process.argv[3]))
)
  throw Error('Expected a site directory and optionally --once or --init');
if (process.argv[3] === '--init') {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  console.log(enrollment(resolve(dir, 'site.pem')));
  process.exit(0);
}
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').trim();
const cfg = settings.parse(JSON.parse(read('peers.json')));
const local = createPrivateKey(read('site.pem'));
const endpoint = { ports: { gateway: cfg.gateway, ledger: 0, control: 0 }, timeout: 1500 };
const channel: Transport = async (role, path, body) => {
  if (cfg.mode === 'report' && role !== 'analyst') throw Error('Reporter cannot submit');
  const tokens = { [role]: read(`${role}.token`) };
  return call({ ...endpoint, tokens }, 'gateway', role, path, body);
};
if (cfg.mode === 'report') {
  if (process.argv[3]) throw Error('A reporter is a persistent service');
  const app = reporter(cfg.scope, local, createPublicKey(cfg.reader), async () => {
    const result = await channel('analyst', `/v1/observations/${cfg.scope}`);
    if (result.status !== 200) throw Error('Local observation unavailable');
    return observation.parse(result.data);
  });
  await app.listen({ host: '127.0.0.1', port: cfg.listen });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw Error('No local listener');
  console.log('Site reporter ready on loopback', address.port);
  process.send?.({ port: address.port });
  process.once('disconnect', () => void app.close());
  process.once('SIGTERM', () => void app.close());
} else {
  const peers = cfg.peers.map((p) => ({ port: p.port, key: createPublicKey(p.key) }));
  const once = process.argv[3] === '--once';
  do {
    try {
      const outcome = await corroborate(cfg.scope, local, peers, channel);
      console.log(JSON.stringify(outcome));
      if (once && outcome.submitted && 'status' in outcome && outcome.status !== 200)
        process.exitCode = 1;
    } catch {
      console.error('Cannot confirm local decision. Check enrollment and the gateway.');
      if (once) process.exitCode = 1;
    }
    if (!once) await sleep(5000);
  } while (!once);
}
