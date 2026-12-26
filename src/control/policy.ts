import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadPolicy } from '@open-policy-agent/opa-wasm';
import { type Alert, type Incident, type Role, scopes } from '../contracts.ts';

const read = (name: string) => readFileSync(new URL(`../../policy/${name}`, import.meta.url));
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const moduleBytes = read('guard.wasm');
export const policyHash = hash(moduleBytes);
const manifest = JSON.parse(read('manifest.json').toString());
if (hash(read('guard.rego')) !== manifest.source || policyHash !== manifest.wasm)
  throw Error('Run npm run policy:build');
const policy = await loadPolicy(new Uint8Array(moduleBytes));
export function allowed(
  op: 'contain' | 'approve' | 'release' | 'recheck',
  role: Role,
  signal: Alert,
  x?: Incident,
  trial = false,
  adjusted = false,
) {
  const { scope, action } = signal.data;
  const result = policy.evaluate({
    op,
    role,
    scope,
    action,
    registered: Object.keys(scopes),
    profile: scopes[scope],
    rule: signal.rule.id,
    level: signal.rule.level,
    now: Date.now(),
    trial,
    adjusted,
    ...(x
      ? {
          state: x.state,
          reason: x.reason,
          hold_confirmed: ['review', 'approved'].includes(x.state),
          expected: x.expected,
          actual: x.actual,
          deadline: x.deadline,
          approvals: x.approvals,
        }
      : {}),
  });
  if (!Array.isArray(result) || result.length !== 1 || typeof result[0]?.result !== 'boolean')
    throw Error('Indeterminate policy');
  return result[0].result === true;
}
