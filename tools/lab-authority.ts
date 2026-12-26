import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Config, Scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { type Review, review } from '../src/review.ts';
import { signFreeze, signReview } from '../src/reviewer-keys.ts';
// Exercise-only helper for synthetic fixtures with both signing roles.
export function channel(c: Config, scope: Scope) {
  const send = (path: string, body?: unknown) =>
    call(c, 'gateway', 'guardian', `/v1/safety/${path}`, body);
  function freeze(generation = 0) {
    const order = { scope, id: randomUUID(), generation, deadline: Date.now() + 60000 };
    return { order, proof: signFreeze(c.dir, order) };
  }
  const prepare = async (ref: string) => review.parse((await send('prepare', { scope, ref })).data);
  async function approved(r: Review) {
    const security = signReview(c.dir, 'security', r);
    const owner = signReview(c.dir, 'owner', r);
    const result = await call(c, 'ledger', 'receipt_reader', '/v1/attestations', r);
    assert.equal(result.status, 200);
    return { approval: { review: r, signatures: { security, owner } }, witness: result.data };
  }
  return { send, freeze, prepare, approved };
}
