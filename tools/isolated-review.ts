import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Config } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { reviewers } from '../src/review.ts';
import { approveIncident } from './approval.ts';

const [who, cmd, arg, version, amount] = process.argv.slice(2);
const role = z.enum(reviewers).parse(who);
const c: Config = JSON.parse(readFileSync('/review/config.json', 'utf8'));
if (
  c.network !== 'compose' ||
  c.dir !== '/review' ||
  Object.keys(c.tokens).sort().join() !== ['inspector', 'receipt_reader', role].sort().join() ||
  !existsSync(`/review/review-${role}.pem`) ||
  reviewers.some((other) => role !== other && existsSync(`/review/review-${other}.pem`)) ||
  existsSync('/operator/config.json') ||
  existsSync('/run/guard/witness.pem')
)
  throw Error('Unexpected reviewer mount or credential set');
if (cmd === 'list') {
  const r = await call(c, 'control', role, '/v1/incidents');
  if (r.status !== 200) throw Error('Unable to retrieve incident list');
  console.log(JSON.stringify(r.data, null, 2));
} else if (cmd === 'sign' && version && amount) {
  console.log(await approveIncident(c, role, arg, Number(version), Number(amount)));
} else throw Error('Expected list or sign ID VERSION EXPOSURE');
