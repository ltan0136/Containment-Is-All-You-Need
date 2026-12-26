import { readFileSync } from 'node:fs';
import type { Config } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { incoming } from '../src/integrations/wazuh.ts';

// One bounded alert per invocation. The sender retains its original event on failure.
const c: Config = JSON.parse(readFileSync('/run/guard/config.json', 'utf8'));
let size = 0;
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > 16384) throw Error('Alert too large');
  chunks.push(chunk);
}
try {
  const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  incoming(raw);
  const r = await call(c, 'control', 'wazuh', '/v1/integrations/wazuh', raw);
  if (r.status !== 202) throw Error('Delivery failed');
  console.log('One Wazuh event acknowledged');
} catch {
  console.error('Delivery unconfirmed. Keep the original event for review.');
  process.exitCode = 1;
}
