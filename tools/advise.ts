import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { limits } from '../src/admission.ts';
import { observation } from '../src/analysis/features.ts';
import { trainPlanner } from '../src/analysis/planner.ts';
import { scope, scopes } from '../src/contracts.ts';

const name = scope.parse(process.argv[2] ?? 'store-A17');
const score = trainPlanner();
const token = readFileSync(resolve('.guard/analyst.token'), 'utf8').trim();
const response = await fetch(`http://127.0.0.1:8411/v1/observations/${name}`, {
  headers: { authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(3000),
  redirect: 'error',
});
if (!response.ok) throw Error('Missing local observations');
const observed = observation.parse(await response.json());
console.log(
  JSON.stringify(
    {
      mode: 'read_only',
      scope: name,
      unit: limits[scopes[name].risk].unit,
      observed,
      ...score([observed])[0],
    },
    null,
    2,
  ),
);
