import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { singleAgent, step, type Transport } from '../src/analysis/agent.ts';
import { scope } from '../src/contracts.ts';

const name = scope.parse(process.argv[2]);
const watch = process.argv[3] === '--watch';
if (process.argv.length !== (watch ? 4 : 3)) throw Error('Usage: npm run agent -- SCOPE [--watch]');
const decide = singleAgent();
const channel: Transport = async (role, path, body) => {
  const token = readFileSync(resolve('.guard', `${role}.token`), 'utf8').trim();
  const response = await fetch(`http://127.0.0.1:8411${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(2500),
    redirect: 'error',
  });
  return { status: response.status, data: await response.json() };
};
do {
  try {
    const result = await step(name, channel, decide);
    console.log(JSON.stringify({ scope: name, ...result }));
    if (!watch && result.submitted && result.status !== 200) process.exitCode = 1;
  } catch {
    console.error('Indeterminate agent cycle. Check gateway state before assuming an effect.');
    if (!watch) process.exitCode = 1;
  }
  if (watch) await delay(5000);
} while (watch);
