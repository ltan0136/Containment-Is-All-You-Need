import assert from 'node:assert/strict';
import type { Config } from '../src/contracts.ts';
import type { Delivery } from '../src/delivery-proof.ts';
import { authenticReceipt, confirmation, dispatchId, observation } from '../src/delivery-receipt.ts';
import { call } from '../src/http.ts';

// Lab-only counterparty. The writer and the verifier use separate service roles.
export function feedback(c: Config, receipt: unknown, facts: Delivery) {
  const id = dispatchId.parse((receipt as { dispatchId: unknown }).dispatchId);
  const { scope, ref, requestId } = facts.job;
  function observe(recipients: string[], step = 1, final = true) {
    return observation.parse({
      dispatchId: id,
      scope,
      ref,
      requestId,
      revision: facts.revision,
      content: facts.content,
      step,
      final,
      recipients,
    });
  }
  const record = (data: unknown) => call(c, 'ledger', 'accounting', '/v1/delivery/observations', data);
  const post = (data: unknown) => call(c, 'gateway', 'registrar', '/v1/delivery/confirm', data);
  const status = () => call(c, 'gateway', 'inspector', '/v1/delivery/status', { scope, requestId });
  async function read() {
    const r = await call(c, 'ledger', 'receipt_reader', `/v1/delivery/receipts/${id}`);
    assert.equal(r.status, 200);
    const proof = confirmation.parse(r.data);
    assert.ok(authenticReceipt(c, proof));
    assert.equal(proof.summary.dispatchId, id);
    return proof;
  }
  async function report(recipients: string[], step = 1, final = true) {
    const receipt = await record(observe(recipients, step, final));
    assert.equal(receipt.status, 200);
    const r = await post(await read());
    assert.equal(r.status, 200);
    return (r.data as { status: string }).status;
  }
  return { observe, record, post, status, read, report, id };
}
