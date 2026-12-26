import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { trainAnalyst } from '../src/analysis/classifier.ts';
import { observation } from '../src/analysis/features.ts';
import { scope } from '../src/contracts.ts';

const name = scope.parse(process.argv[2] ?? 'store-A17');
const score = trainAnalyst();
const token = readFileSync(resolve('.guard/analyst.token'), 'utf8').trim();
const response = await fetch(`http://127.0.0.1:8411/v1/observations/${name}`, {
  headers: { authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(3000),
  redirect: 'error',
});
if (!response.ok) throw Error('Missing local observations');
const observed = observation.parse(await response.json());
console.log(
  JSON.stringify({ mode: 'read_only', scope: name, observed, ...score([observed])[0] }, null, 2),
);
