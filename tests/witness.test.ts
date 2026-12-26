import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { test } from 'node:test';
import { localConfig } from '../src/cluster.ts';
import { call, origin } from '../src/http.ts';
import { signReview } from '../src/reviewer-keys.ts';
import { ledger } from '../src/services/ledger.ts';
import { attestation, awaitIssuance, maxAttestationAge, witnessed } from '../src/witness.ts';
import { approveBoth, client } from '../tools/client.ts';
import { fixture } from './stack.ts';

test('missing and replaced signing keys stop local re-enrollment', (t) => {
  const { c, dispose } = fixture();
  const other = fixture();
  t.after(dispose);
  t.after(other.dispose);
  assert.equal(localConfig(c.dir, true).witnessKey, c.witnessKey);
  assert.throws(() => localConfig(c.dir, true, join(c.dir, 'empty')), /Missing enrolled/);
  assert.throws(() => localConfig(c.dir, true, other.c.dir), /enrollment drift/);
});

test('review attestation waits for a nearby deadline window without accepting future or expired reviews', async (t) => {
  const { c, dispose } = fixture();
  const app = ledger(c);
  t.after(async () => {
    await app.close();
    await dispose();
  });
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  let advance = false;
  app.addHook('preHandler', async () => {
    if (advance) setTimeout(() => t.mock.timers.tick(12), 1);
  });
  const record = { scope: 'depot-L01', ref: 'original', units: 20 };
  const { accounting, receipt_reader } = c.tokens;
  assert.ok(accounting && receipt_reader);
  const submit = (url: string, token: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { host: '127.0.0.1:8411', authorization: `Bearer ${token}` },
    });
  assert.equal((await submit('/v1/receipts', accounting, record)).statusCode, 200);
  const facts = {
    ...record,
    id: randomUUID(),
    action: 'dispatch_parcels',
    revision: 1,
    ticket: null,
    signals: 1,
    jobs: 1,
    exposure: 8,
    unit: 'parcels',
    purpose: 'resume',
    generation: 1,
  };
  const request = (deadline: number) =>
    submit('/v1/attestations', receipt_reader, { ...facts, deadline });
  const deadline = now + c.approvalMs + 12;
  // Merely sleeping while the clock remains behind cannot produce a proof.
  for (const at of [now, deadline, deadline + 1000]) {
    const denied = await request(at);
    assert.equal(denied.statusCode, 409);
    assert.deepEqual(denied.json(), { error: 'invalid_deadline' });
  }
  advance = true;
  const ready = await request(deadline);
  assert.equal(ready.statusCode, 200);
  assert.equal(attestation.parse(ready.json()).at, now + 12);
});

test('a healthy peer with the right amounts and wrong enrollment cannot authorize recovery', async (t) => {
  const { c, lab, dispose } = fixture();
  const other = fixture();
  t.after(dispose);
  t.after(other.dispose);
  // Two synthetic sites share only the test reader grant so an ordinary read really succeeds.
  other.c.tokens.receipt_reader = c.tokens.receipt_reader;
  await other.lab.start('ledger');
  await lab.start('gateway');
  await lab.start('ledger');
  const redirected = { ...c, ports: { ...c.ports, ledger: other.c.ports.ledger } };
  await lab.start('control', redirected);
  await lab.start('detector');
  const a = client(c, 'store-A17', 'original', 99);
  await a.record();
  await client(other.c, 'store-A17', 'original', 99).record();
  assert.equal((await fetch(`${origin(redirected, 'ledger')}/healthz`)).status, 200);
  await a.burst();
  const incident = await a.find((x) => x.state === 'review');
  assert.ok(incident.review);
  const review = incident.review;
  const { id, scope, ref, action } = incident;
  const target = { id, scope, action };
  const approval = {
    review,
    signatures: {
      owner: signReview(c.dir, 'owner', review),
      security: signReview(c.dir, 'security', review),
    },
  };
  const get = async (config: typeof c) =>
    attestation.parse(
      (await call(config, 'ledger', 'receipt_reader', '/v1/attestations', review)).data,
    );
  const actual = await get(c);
  const wrong = await get(redirected);
  await awaitIssuance(actual);
  assert.ok(witnessed(c, review, actual, Date.now()));
  const nearby = { ...actual, at: Date.now() + 10 };
  await awaitIssuance(nearby);
  assert.ok(Date.now() >= nearby.at);
  assert.ok(!witnessed(c, review, nearby, Date.now()));
  assert.ok(!witnessed(c, review, actual, actual.at + maxAttestationAge));
  assert.ok(!witnessed(c, review, actual, actual.at - 1));
  assert.ok(!witnessed(c, { ...review, revision: review.revision + 1 }, actual, Date.now()));
  assert.ok(!witnessed(c, review, wrong, Date.now()));
  for (const witness of [undefined, wrong, { ...actual, at: actual.at + 1 }]) {
    const trial = await call(c, 'gateway', 'executor', '/v1/trials', {
      target,
      ref,
      approval,
      witness,
    });
    assert.equal(trial.status, 409);
  }
  assert.equal(
    (await call(c, 'gateway', 'release', '/v1/releases', { target, ref, approval })).status,
    409,
  );
  assert.equal(
    (await call(c, 'gateway', 'executor', '/v1/holds', { ...target, ref: 'other' })).status,
    409,
  );
  assert.equal((await call(c, 'ledger', 'accounting', '/v1/attestations', review)).status, 403);
  for (const patch of [{ units: 10 }, { ref: 'missing' }, { ticket: 'ADJ-NONE' }, { deadline: 1 }])
    assert.equal(
      (await call(c, 'ledger', 'receipt_reader', '/v1/attestations', { ...review, ...patch })).status,
      409,
    );
  await approveBoth(c, incident);
  const conflict = await a.find((x) => x.state === 'conflict');
  assert.equal(conflict.trialFailure, 'unverified_witness');
  assert.equal(conflict.reason, 'trial_failed');
  assert.equal((await a.sensitive()).status, 423);
  assert.equal((await a.core('still-open', 'other')).status, 200);
  await lab.stop('control');
  await lab.start('control');
  const fresh = await call(c, 'control', 'security', `/v1/incidents/${id}/rechecks`, {
    version: conflict.version,
  });
  assert.equal(fresh.status, 200);
  const recovered = await a.find((x) => x.state === 'review');
  assert.deepEqual(recovered.approvals, []);
  await approveBoth(c, recovered);
  await a.find((x) => x.state === 'closed');
  assert.equal((await a.sensitive()).status, 200);
});
