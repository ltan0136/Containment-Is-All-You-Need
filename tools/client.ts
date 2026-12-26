import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Config, type Incident, type Scope, scopes } from '../src/contracts.ts';
import { call } from '../src/http.ts';

import { signReview } from '../src/reviewer-keys.ts';
export function client(c: Config, scope: Scope, ref: string, units: number) {
  const profile = scopes[scope];
  const send = (risk: boolean, requestId = randomUUID() as string, reference = ref) =>
    call(c, 'gateway', 'client', '/v1/operations', {
      scope,
      ref: reference,
      requestId,
      action: risk ? profile.risk : profile.core,
      ...(risk ? {} : { units }),
    });
  const core = (requestId?: string, reference?: string) => send(false, requestId, reference);
  const sensitive = (requestId?: string) => send(true, requestId);
  const record = (n = units) =>
    call(c, 'ledger', 'accounting', '/v1/receipts', { scope, ref, units: n });
  async function burst() {
    assert.equal((await core()).status, 200);
    for (let i = 0; i < 3; i++) assert.equal((await sensitive()).status, 200);
  }
  async function find(check: (t: Incident) => boolean, timeout = 12000) {
    const end = Date.now() + timeout;
    let last = 'no incident';
    do {
      const incidents = await call(c, 'control', 'observer', '/v1/incidents');
      assert.equal(incidents.status, 200);
      const incident = (incidents.data as Incident[]).find((t) => t.ref === ref && t.scope === scope);
      if (incident) {
        if (check(incident)) return incident;
        last = `${incident.state} (${incident.reason}, ${incident.trialFailure ?? 'no trial failure'})`;
      }
      await sleep(40);
    } while (Date.now() < end);
    throw Error(`Timed out waiting for ${scope}/${ref}. Last state: ${last}`);
  }
  return { burst, core, sensitive, record, find };
}
export function vote(
  c: Config,
  x: Pick<Incident, 'id' | 'version' | 'review'>,
  role: 'security' | 'owner' | 'observer',
) {
  return call(c, 'control', role, `/v1/incidents/${x.id}/approvals`, {
    version: x.version,
    proof: role !== 'observer' && x.review ? signReview(c.dir, role, x.review) : undefined,
  });
}
export async function approveBoth(c: Config, x: Incident) {
  const first = await vote(c, x, 'security');
  assert.equal(first.status, 200);
  const second = await vote(c, first.data as Incident, 'owner');
  assert.equal(second.status, 200);
}
