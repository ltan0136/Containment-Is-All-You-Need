import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { type Config, scopes } from '../src/contracts.ts';
import {
  audienceHash,
  type DeliveryScope,
  intent,
  type Selection,
  type Source,
  sourceMs,
} from '../src/delivery-proof.ts';
import { call } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { signDelivery, signDirective } from '../src/reviewer-keys.ts';
import { attestation, awaitIssuance, witnessed } from '../src/witness.ts';
import { namedClient } from './lab-reserve.ts';

// Synthetic fixture only. Restrict real couriers to the signed messages for their work.
export function handles(first: number, n: number) {
  return Array.from({ length: n }, (_, i) => `r-${(i + first).toString(16).padStart(32, '0')}`);
}

export async function distribution(c: Config, scope: DeliveryScope, principal: string) {
  const actor = await namedClient(c, scope, principal);
  function directive(ref: string, s: Selection, revision = 1, expires = Date.now() + sourceMs - 1000) {
    const source: Source = {
      scope,
      ref,
      revision,
      expires,
      content: fingerprint(s.payload),
      recipients: s.recipients,
    };
    return { source, signature: signDirective(c.dir, source) };
  }
  const register = (data: unknown) => call(c, 'gateway', 'registrar', '/v1/delivery/sources', data);
  const withdraw = (recipient: string) => {
    const withdrawal = { scope, recipient };
    return call(c, 'gateway', 'registrar', '/v1/delivery/withdrawals', {
      withdrawal,
      signature: signDirective(c.dir, withdrawal),
    });
  };
  function request(ref: string, selection: Selection, requestId: string = randomUUID()) {
    const action = scopes[scope].risk;
    const job = {
      scope,
      ref,
      action,
      requestId,
      ...(action === 'export_report' ? { quantity: selection.recipients.length } : {}),
    };
    return { job, selection };
  }
  const prepare = (data: unknown) => actor.send('/v1/delivery/prepare', data);
  const send = (data: unknown) => actor.send('/v1/delivery/commit', data);
  async function approve(input: ReturnType<typeof request>) {
    const result = await prepare(input);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const facts = intent.parse(result.data);
    const { selection } = input;
    assert.equal(facts.principal, principal);
    assert.ok(isDeepStrictEqual(facts.job, input.job));
    assert.equal(facts.size, selection.recipients.length);
    assert.equal(facts.content, fingerprint(selection.payload));
    assert.equal(facts.audience, audienceHash(selection.recipients));
    const evaluation = { intent: facts, selection };
    const check = await call(c, 'gateway', 'inspector', '/v1/delivery/check', evaluation);
    assert.equal(check.status, 200);
    assert.deepEqual(check.data, { matched: true, requestId: facts.job.requestId });
    const proof = await call(c, 'ledger', 'receipt_reader', '/v1/delivery-attestations', facts);
    assert.equal(proof.status, 200);
    const witness = attestation.parse(proof.data);
    await awaitIssuance(witness);
    assert.ok(witnessed(c, facts, witness, Date.now()));
    const signatures = {
      security: signDelivery(c.dir, 'security', facts),
      owner: signDelivery(c.dir, 'owner', facts),
    };
    return { ...evaluation, witness, signatures };
  }
  return { actor, register, directive, withdraw, request, prepare, send, approve };
}
