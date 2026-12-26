import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { admission, jobLimits } from '../src/admission.ts';
import { type Config, type Operation, type Scope, scopes } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { reservation, reservationMs } from '../src/reservation-proof.ts';
import { gateway } from '../src/services/gateway.ts';
import { approveBoth, client } from '../tools/client.ts';
import { channel } from '../tools/lab-authority.ts';
import { bookingFor, namedClient } from '../tools/lab-reserve.ts';
import { status } from '../tools/status.ts';
import { deliverProposal, fixture } from './stack.ts';

function job(scope: Scope, quantity?: number, requestId: string = randomUUID()): Operation {
  return {
    scope,
    action: scopes[scope].risk,
    requestId,
    ref: 'anchor',
    ...(quantity ? { quantity } : {}),
  };
}
async function setup(c: Config, scope: Scope, units = 1) {
  const a = client(c, scope, 'anchor', units);
  assert.equal((await a.core()).status, 200);
  assert.equal((await a.record()).status, 200);
  return namedClient(c, scope, 'booked-client');
}
async function reserved(c: Config, scope: Scope) {
  const r = await call(c, 'gateway', 'executor', `/v1/budgets/${scope}`);
  assert.equal(r.status, 200);
  return (r.data as { reserved: { jobs: number; volume: number } }).reserved;
}

test('outstanding work counts against both lifetime and window job counts, including a single remaining slot', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      'CREATE TABLE operations(scope TEXT,action TEXT,units INTEGER,exposure INTEGER,at INTEGER)',
    );
    const add = db.prepare("INSERT INTO operations VALUES('store-A17','export_members',NULL,1,?)");
    const budget = admission(db);
    const now = jobLimits.windowMs + 1;
    for (let i = 0; i < jobLimits.window - 1; i++) add.run(now);
    const planned = { jobs: 1, volume: 1 };
    assert.throws(() => budget.check('store-A17', 1, now, null, planned), /capacity_reserved/);
    budget.check('store-A17', 1, now);
    for (let i = jobLimits.window - 1; i < jobLimits.total - 1; i++) add.run(now);
    const later = now + jobLimits.windowMs;
    assert.throws(() => budget.check('store-A17', 1, later, null, planned), /capacity_reserved/);
    budget.check('store-A17', 1, later);
  } finally {
    db.close();
  }
});

test('reservations require scope opt-in, two exact signatures, a matching receipt and a named client', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  const name = 'desk-F06';
  await lab.start('gateway');
  await lab.start('ledger');
  const actor = await setup(c, name, 0);
  const input = job(name, 2);
  assert.deepEqual((await actor.prepare(input)).data, { error: 'reservations_disabled' });
  await lab.stop('gateway');
  c.reserve = name;
  await lab.start('gateway');
  assert.equal((await call(c, 'gateway', 'client', '/v1/reservations/prepare', input)).status, 403);
  assert.equal((await actor.prepare(job('desk-F11', 1))).status, 403);
  assert.equal((await actor.prepare(job(name, 3))).status, 423);
  const short = await namedClient(c, name, 'short-life', 30000);
  assert.equal((await short.prepare(input)).status, 403);
  const other = await namedClient(c, name, 'other-client');
  const signed = await bookingFor(c, actor, input);
  const changed = await bookingFor(c, actor, job(name, 1));
  assert.equal((await other.submit(signed)).status, 403);
  assert.equal((await actor.submit({ ...signed, witness: changed.witness })).status, 403);
  assert.equal((await actor.submit({ ...signed, signatures: changed.signatures })).status, 403);
  assert.equal(
    (
      await actor.submit({
        ...signed,
        signatures: { ...signed.signatures, owner: signed.signatures.security },
      })
    ).status,
    403,
  );
  assert.equal(
    (await actor.submit({ ...signed, signatures: { security: signed.signatures.security } })).status,
    400,
  );
  const conflict = client(c, name, 'different', 0);
  await conflict.core();
  await conflict.record(1);
  const intent = reservation.parse((await actor.prepare({ ...job(name, 1), ref: 'different' })).data);
  const witness = await call(c, 'ledger', 'receipt_reader', '/v1/reservation-attestations', intent);
  assert.deepEqual(witness.data, { error: 'receipt_conflict' });
  assert.deepEqual(await reserved(c, name), { jobs: 0, volume: 0 });
  const responses = await Promise.all(Array.from({ length: 6 }, () => actor.submit(signed)));
  assert.ok(responses.every((r) => r.status === 200));
  assert.equal(responses.filter((r) => !(r.data as { replayed: boolean }).replayed).length, 1);
  assert.deepEqual(await reserved(c, name), { jobs: 1, volume: 2 });
  const snapshot = await status({ ports: c.ports, gatewayKey: c.tokens.continuity });
  assert.deepEqual(snapshot.rows.find((x) => x.scope === name)?.restriction?.reserved, {
    jobs: 1,
    volume: 2,
  });
  assert.equal((await actor.submit(changed)).status, 423);
  assert.equal((await other.job(input)).status, 403);
  assert.equal((await actor.job({ ...input, quantity: 1 })).status, 409);
  assert.equal((await actor.job({ ...input, reserved: true })).status, 400);
  assert.deepEqual(await reserved(c, name), { jobs: 1, volume: 2 });
});

test('concurrent ordinary traffic leaves exactly the verified share after restart, and repeated delivery spends once', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  const name = 'store-A17';
  c.reserve = name;
  await lab.start('gateway');
  await lab.start('ledger');
  const actor = await setup(c, name);
  const input = job(name, 50);
  const signed = await bookingFor(c, actor, input);
  assert.equal((await actor.submit(signed)).status, 200);
  await lab.shutdown();
  delete c.reserve;
  await lab.start('gateway');
  const traffic = await Promise.all(
    Array.from({ length: 24 }, () => call(c, 'gateway', 'client', '/v1/operations', job(name, 50))),
  );
  assert.equal(traffic.filter((r) => r.status === 200).length, 3);
  assert.equal(
    traffic.filter(
      (r) => r.status === 423 && (r.data as { error: string }).error === 'capacity_reserved',
    ).length,
    21,
  );
  assert.equal((await call(c, 'gateway', 'client', '/v1/operations', input)).status, 403);
  const attempts = await Promise.all(Array.from({ length: 12 }, () => actor.job(input)));
  assert.ok(attempts.every((r) => r.status === 200));
  assert.equal(attempts.filter((r) => !(r.data as { replayed: boolean }).replayed).length, 1);
  assert.equal(new Set(attempts.map((r) => (r.data as { seq: number }).seq)).size, 1);
  assert.equal((await call(c, 'gateway', 'client', '/v1/operations', input)).status, 403);
  assert.equal((await actor.job(job(name, 1))).status, 423);
  assert.deepEqual(await reserved(c, name), { jobs: 0, volume: 0 });
  assert.equal(((await actor.submit(signed)).data as { status: string }).status, 'spent');
  await lab.shutdown();
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
  try {
    const u = admission(db).read(name, Date.now()).usage;
    assert.equal(u.jobs, 4);
    assert.equal(u.volume, 200);
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM reservations WHERE spent IS NOT NULL').get()?.n,
      1,
    );
  } finally {
    db.close();
  }
});

test('a hold fences both installed and in-flight promises even after dual review and release', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  const name = 'account-U08';
  c.reserve = name;
  await lab.startAll();
  const actor = await setup(c, name, 30);
  const installed = await bookingFor(c, actor, job(name));
  const inFlight = await bookingFor(c, actor, job(name));
  assert.equal((await actor.submit(installed)).status, 200);
  const source = client(c, name, 'anchor', 30);
  for (let i = 0; i < 3; i++) assert.equal((await source.sensitive()).status, 200);
  const incident = await source.find((x) => x.state === 'review');
  assert.deepEqual((await actor.job(installed.intent.job)).data, { error: 'scoped_hold' });
  assert.deepEqual(await reserved(c, name), { jobs: 0, volume: 0 });
  await approveBoth(c, incident);
  await source.find((x) => x.state === 'closed');
  assert.deepEqual((await actor.submit(inFlight)).data, { error: 'reservation_changed' });
  assert.deepEqual((await actor.job(installed.intent.job)).data, { error: 'inactive_reservation' });
  assert.equal((await actor.job(job(name))).status, 200);
});

test('takeover, revocation and core work all take precedence over outstanding reservations', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  const name = 'merchant-M21';
  c.reserve = name;
  await lab.start('gateway');
  await lab.start('ledger');
  const actor = await setup(c, name, 25000);
  const install = async () => {
    const planned = job(name);
    assert.equal((await actor.submit(await bookingFor(c, actor, planned))).status, 200);
    return planned;
  };
  const first = await install();
  const g = channel(c, name);
  assert.equal((await g.send('freeze', g.freeze())).status, 200);
  assert.deepEqual((await actor.job(first)).data, { error: 'manual_takeover' });
  assert.deepEqual((await actor.prepare(job(name))).data, { error: 'manual_takeover' });
  assert.equal((await g.send('resume', await g.approved(await g.prepare('anchor')))).status, 200);
  assert.equal((await actor.job(first)).status, 409);
  const second = await install();
  assert.equal((await client(c, name, 'core-wins', 1500).core(second.requestId)).status, 200);
  assert.deepEqual(await reserved(c, name), { jobs: 0, volume: 0 });
  assert.equal((await actor.job(second)).status, 409);
  const third = await install();
  assert.equal(
    (await call(c, 'gateway', 'registrar', '/v1/clients/booked-client/revoke', {})).status,
    200,
  );
  assert.equal((await actor.job(third)).status, 403);
  assert.deepEqual(await reserved(c, name), { jobs: 0, volume: 0 });
});

test('a reduction after booking still applies at execution and the failed debit is rolled back', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  const name = 'store-B03';
  c.reserve = name;
  c.autonomy = name;
  await lab.start('gateway');
  await lab.start('ledger');
  const actor = await setup(c, name);
  const planned = job(name, 50);
  const signed = await bookingFor(c, actor, planned);
  assert.equal((await actor.submit(signed)).status, 200);
  for (let i = 0; i < 3; i++) assert.equal((await actor.job(job(name, 40))).status, 200);
  const sample = await call(c, 'gateway', 'analyst', `/v1/observations/${name}`);
  const result = await deliverProposal(c, {
    id: randomUUID(),
    request: 'tighten',
    scope: name,
    observedAt: Date.now(),
    observation: sample.data,
  });
  assert.equal(result.status, 200);
  assert.deepEqual((await actor.job(planned)).data, { error: 'temporary_limit' });
  assert.deepEqual(await reserved(c, name), { jobs: 1, volume: 50 });
  await lab.shutdown();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + jobLimits.windowMs + 100 });
  const app = gateway(c);
  try {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/operations',
      headers: { host: '127.0.0.1:8411', authorization: `Bearer ${actor.view.tokens.client}` },
      payload: planned,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().replayed, false);
  } finally {
    await app.close();
  }
});

test('expiry returns capacity and does not convert a late reserved ID into ordinary work', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  const name = 'desk-F11';
  c.reserve = name;
  await lab.start('gateway');
  await lab.start('ledger');
  const actor = await setup(c, name, 0);
  const input = job(name, 2);
  const signed = await bookingFor(c, actor, input);
  assert.equal((await actor.submit(signed)).status, 200);
  await lab.shutdown();
  t.mock.timers.enable({ apis: ['Date'], now: signed.intent.issued + reservationMs });
  const app = gateway(c);
  try {
    const send = (payload: Operation) =>
      app.inject({
        method: 'POST',
        url: '/v1/operations',
        headers: { host: '127.0.0.1:8411', authorization: `Bearer ${actor.view.tokens.client}` },
        payload,
      });
    assert.equal((await send(input)).statusCode, 409);
    for (let i = 0; i < 2; i++) assert.equal((await send(job(name, 5))).statusCode, 200);
    t.mock.timers.tick(jobLimits.windowMs);
    for (let i = 0; i < 2; i++) assert.equal((await send(job(name, 5))).statusCode, 200);
    assert.deepEqual((await send(job(name, 1))).json(), { error: 'cumulative_limit' });
  } finally {
    await app.close();
  }
});
