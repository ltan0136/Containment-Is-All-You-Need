import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type Config, type Depot, id } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import {
  custody,
  inventory,
  type Manifest,
  type Order,
  packingList,
  type Scan,
  shipment,
  verifiedCustody,
} from '../src/logistics/proof.ts';
import { signShipment } from '../src/reviewer-keys.ts';
import { attestation, awaitIssuance, witnessed } from '../src/witness.ts';
import { client } from './client.ts';
import { namedClient } from './lab-reserve.ts';

// These roles belong to independent operators. The fixture orchestrates them for isolated tests.
export async function depotClient(c: Config, scope: Depot, principal: string) {
  const actor = await namedClient(c, scope, principal);
  const receive = (ref: string, units: number, requestId: string = randomUUID()) =>
    actor.job({ scope, ref, units, action: 'receive_stock', requestId });
  async function register(ref: string, units: number) {
    assert.equal((await receive(ref, units)).status, 200);
    assert.equal((await client(c, scope, ref, units).record()).status, 200);
  }
  async function stock(ref: string) {
    const r = await call(actor.view, 'gateway', 'client', `/v1/stock/${scope}/${ref}`);
    assert.equal(r.status, 200);
    return inventory.parse(r.data);
  }
  function plan(ref: string, first: number, n: number, requestId: string = randomUUID()): Order {
    const labels = Array.from({ length: n }, (_, i) => `PKG-${String(first + i).padStart(8, '0')}`);
    return {
      job: { scope, ref, action: 'dispatch_parcels', quantity: n, requestId },
      manifest: { scope, ref, carrier: 'express-a', destination: 'zone-013', labels },
    };
  }
  const prepare = (data: unknown) => actor.send('/v1/parcels/prepare', data);
  const commit = (data: unknown) => actor.send('/v1/parcels/dispatch', data);
  async function approve(input: Order) {
    const draft = await prepare(input);
    assert.equal(draft.status, 200, JSON.stringify(draft.data));
    const intent = shipment.parse(draft.data);
    assert.equal(intent.principal, principal);
    assert.deepEqual(intent.job, input.job);
    assert.equal(intent.manifestHash, packingList(input.manifest));
    assert.equal(intent.onHand, (await stock(input.job.ref)).onHand);
    const evaluation = { intent, manifest: input.manifest };
    const match = await call(c, 'gateway', 'inspector', '/v1/parcels/check', evaluation);
    assert.equal(match.status, 200);
    assert.deepEqual(match.data, { matched: true, requestId: input.job.requestId });
    const proof = await call(c, 'ledger', 'receipt_reader', '/v1/parcels/attestations', intent);
    assert.equal(proof.status, 200);
    const witness = attestation.parse(proof.data);
    await awaitIssuance(witness);
    assert.ok(witnessed(c, intent, witness, Date.now()));
    const signatures = {
      security: signShipment(c.dir, 'security', intent),
      owner: signShipment(c.dir, 'owner', intent),
    };
    return { ...evaluation, signatures, witness };
  }
  async function send(input: Order) {
    const data = await approve(input);
    const r = await commit(data);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const tracking = id.parse((r.data as { tracking?: unknown }).tracking);
    return { data, tracking, manifest: input.manifest };
  }
  return { actor, receive, register, stock, plan, prepare, commit, approve, send };
}

export function handoff(c: Config, item: { tracking: string; manifest: Manifest }) {
  const { tracking, manifest } = item;
  const record = (stage: Scan['stage'], actual = manifest) =>
    call(c, 'ledger', stage === 'pickup' ? 'courier' : 'recipient', '/v1/parcels/scans', {
      tracking,
      manifest: actual,
      stage,
    });
  async function proof(stage: Scan['stage']) {
    const response = await call(
      c,
      'ledger',
      'receipt_reader',
      `/v1/parcels/scans/${tracking}/${stage}`,
    );
    assert.equal(response.status, 200);
    const signed = custody.parse(response.data);
    assert.ok(verifiedCustody(c, signed));
    assert.equal(signed.observed.tracking, tracking);
    assert.equal(signed.observed.stage, stage);
    return signed;
  }
  const submit = (data: unknown) => call(c, 'gateway', 'registrar', '/v1/parcels/reconcile', data);
  async function report(stage: Scan['stage'], actual = manifest) {
    const receipt = await record(stage, actual);
    assert.equal(receipt.status, 200, JSON.stringify(receipt.data));
    const result = await submit(await proof(stage));
    assert.equal(result.status, 200);
    return (result.data as { status: string }).status;
  }
  return { record, proof, submit, report };
}
