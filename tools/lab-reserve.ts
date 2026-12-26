import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Config, Operation, Scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { type Reservation, reservation } from '../src/reservation-proof.ts';
import { signReservation } from '../src/reviewer-keys.ts';
import { awaitIssuance, witnessed } from '../src/witness.ts';

// Synthetic lab only. A real client must never receive either reviewer's key.
export async function namedClient(c: Config, scope: Scope, principal: string, lifetime = 600000) {
  const token = randomBytes(32).toString('hex');
  const grant = await call(c, 'gateway', 'registrar', '/v1/clients', {
    principal,
    scope,
    digest: fingerprint(token),
    expires: Date.now() + lifetime,
  });
  assert.equal(grant.status, 200);
  const view = { ports: c.ports, tokens: { client: token }, timeout: c.timeout };
  const send = (path: string, data: unknown) => call(view, 'gateway', 'client', path, data);
  const prepare = (job: Operation) => send('/v1/reservations/prepare', job);
  const submit = (input: unknown) => send('/v1/reservations', input);
  const job = (input: unknown) => send('/v1/operations', input);
  return { prepare, submit, job, view, send };
}
export async function signedBooking(c: Config, intent: Reservation) {
  const check = await call(c, 'gateway', 'inspector', '/v1/reservations/check', intent);
  assert.equal(check.status, 200);
  assert.deepEqual(check.data, { matched: true, id: intent.id });
  const witness = await call(c, 'ledger', 'receipt_reader', '/v1/reservation-attestations', intent);
  assert.equal(witness.status, 200);
  await awaitIssuance(witness.data);
  assert.ok(witnessed(c, intent, witness.data, Date.now()));
  const signatures = {
    owner: signReservation(c.dir, 'owner', intent),
    security: signReservation(c.dir, 'security', intent),
  };
  return { intent, signatures, witness: witness.data };
}
export async function bookingFor(
  c: Config,
  actor: Awaited<ReturnType<typeof namedClient>>,
  job: Operation,
) {
  const response = await actor.prepare(job);
  assert.equal(response.status, 200);
  return signedBooking(c, reservation.parse(response.data));
}
