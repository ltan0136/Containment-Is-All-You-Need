import { readFileSync } from 'node:fs';
import type { Config } from './contracts.ts';

const c: Config & { front: string } = JSON.parse(readFileSync('/run/guard/config.json', 'utf8'));
if (c.network !== 'compose' || c.dir !== '/state') throw Error('Missing isolated service config');
const service = process.argv[2];
if (service === 'detector') {
  (await import('./services/detector.ts')).detector(c);
} else if (
  service === 'gateway' ||
  service === 'control' ||
  service === 'ledger' ||
  service === 'shop'
) {
  const app =
    service === 'gateway'
      ? (await import('./services/gateway.ts')).gateway(c)
      : service === 'control'
        ? (await import('./services/control.ts')).control(c)
        : service === 'ledger'
          ? (await import('./services/ledger.ts')).ledger(c)
          : (await import('./services/shop.ts')).shop(c, c.front);
  await app.listen({ host: '0.0.0.0', port: service === 'shop' ? 8413 : c.ports[service] });
  process.once('SIGTERM', () => void app.close());
} else throw Error('Unknown service');
