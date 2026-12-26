import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { budgetSnapshot } from '../src/assets.ts';
import { id } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { parcelStatus, shipment } from '../src/logistics/proof.ts';
import { approveBoth, client } from '../tools/client.ts';
import { inspectState } from '../tools/doctor.ts';
import { channel } from '../tools/lab-authority.ts';
import { depotClient, handoff } from '../tools/lab-logistics.ts';
import { bookingFor } from '../tools/lab-reserve.ts';
import { fixture } from './stack.ts';

const site = 'depot-L01',
  peer = 'depot-L02';
test('only an exact independently checked shipment can consume a named lot, its reservation and globally unique labels', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  c.reserve = site;
  await lab.start('gateway');
  await lab.start('ledger');
  const a = await depotClient(c, site, 'sender-one'),
    b = await depotClient(c, peer, 'sender-two');
  assert.equal((await client(c, site, 'lot', 10).core()).status, 403);
  assert.equal((await a.receive('empty', 0)).status, 400);
  assert.equal((await a.receive('too-many', 1001)).status, 400);
  await a.register('lot', 10);
  await b.register('lot', 10);
  assert.equal((await call(b.actor.view, 'gateway', 'client', `/v1/stock/${site}/lot`)).status, 403);
  assert.equal((await call(c, 'gateway', 'client', `/v1/stock/${site}/lot`)).status, 403);
  const plan = a.plan('lot', 1, 4);
  const capacity = await bookingFor(c, a.actor, plan.job);
  assert.equal((await a.actor.submit(capacity)).status, 200);
  assert.deepEqual((await a.actor.job(plan.job)).data, { error: 'manifest_required' });
  assert.equal((await a.prepare(a.plan('lot', 1, 21))).status, 400);
  assert.equal((await a.prepare(a.plan('lot', 1, 11))).status, 409);
  for (const labels of [
    [],
    ['PKG-000001'],
    [...plan.manifest.labels].reverse(),
    Array(4).fill('PKG-000001'),
  ]) {
    assert.equal((await a.prepare({ ...plan, manifest: { ...plan.manifest, labels } })).status, 400);
  }
  const first = await a.approve(plan);
  assert.equal((await b.commit(first)).status, 403);
  const neighbor = await depotClient(c, site, 'alternate');
  assert.equal((await neighbor.commit(first)).status, 403);
  const signed = { ...first.signatures, security: first.signatures.owner };
  assert.equal((await a.commit({ ...first, signatures: signed })).status, 403);
  const old = await a.approve(a.plan('lot', 11, 2));
  assert.equal((await a.commit({ ...first, witness: old.witness })).status, 403);
  for (const patch of [
    { destination: 'zone-190' },
    { carrier: 'express-b' },
    { labels: a.plan('lot', 21, 4).manifest.labels },
  ]) {
    assert.deepEqual((await a.commit({ ...first, manifest: { ...first.manifest, ...patch } })).data, {
      error: 'shipment_changed',
    });
  }
  const budget = async () =>
    budgetSnapshot(site, (await call(c, 'gateway', 'executor', `/v1/budgets/${site}`)).data);
  assert.equal((await budget())?.reserved?.volume, 4);
  const batch = await Promise.all(Array.from({ length: 8 }, () => a.commit(first)));
  assert.ok(batch.every((x) => x.status === 200));
  const records = batch.map((r) => r.data as { tracking: string; replayed: boolean });
  assert.equal(records.filter((x) => !x.replayed).length, 1);
  assert.equal(new Set(records.map((x) => x.tracking)).size, 1);
  assert.equal((await budget())?.reserved?.volume, 0);
  assert.equal((await budget())?.inventory?.staged, 4);
  assert.deepEqual((await a.commit(old)).data, { error: 'pickup_pending' });
  assert.deepEqual((await b.prepare(b.plan('lot', 1, 4))).data, { error: 'label_already_used' });
  const parcel = handoff(c, { tracking: id.parse(records[0].tracking), manifest: first.manifest });
  assert.equal(await parcel.report('pickup'), 'transit');
  assert.deepEqual((await a.commit(old)).data, { error: 'shipment_changed' });
  assert.equal(await parcel.report('delivery'), 'delivered');
  assert.equal((await a.stock('lot')).onHand, 6);
  const final = await a.send(a.plan('lot', 11, 6));
  assert.equal((await a.stock('lot')).onHand, 0);
  assert.equal(await handoff(c, final).report('pickup'), 'transit');
  assert.deepEqual((await a.prepare(a.plan('lot', 99, 1))).data, { error: 'insufficient_stock' });
  assert.equal((await budget())?.usage.volume, 10);
});

test('courier and recipient scans are separate, ordered and immutable across restarts, without double debit', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = await depotClient(c, site, 'scan-clerk');
  await a.register('inbound', 12);
  const record = await a.send(a.plan('inbound', 1, 8));
  const route = handoff(c, record);
  const { tracking, manifest } = record;
  const post = '/v1/parcels/scans';
  assert.equal((await route.record('delivery')).status, 409);
  for (const role of ['recipient', 'accounting', 'receipt_reader', 'registrar'] as const) {
    assert.equal(
      (await call(c, 'ledger', role, post, { tracking, manifest, stage: 'pickup' })).status,
      403,
    );
  }
  assert.deepEqual((await route.record('pickup')).data, { stage: 'pickup', replayed: false });
  assert.deepEqual((await route.record('pickup')).data, { stage: 'pickup', replayed: true });
  assert.equal((await route.record('pickup', { ...manifest, destination: 'zone-999' })).status, 409);
  assert.equal(
    (await call(c, 'ledger', 'courier', post, { tracking, manifest, stage: 'delivery' })).status,
    403,
  );
  const pickup = await route.proof('pickup');
  assert.equal((await route.record('delivery')).status, 200);
  const delivered = await route.proof('delivery');
  assert.equal((await route.submit(delivered)).status, 409);
  assert.equal((await route.submit({ ...pickup, signature: delivered.signature })).status, 403);
  await lab.stop('ledger');
  await lab.stop('gateway');
  await lab.start('gateway');
  await lab.start('ledger');
  assert.equal((await a.stock('inbound')).staged, 8);
  assert.equal((await a.commit(record.data)).status, 200);
  assert.equal((await route.submit(await route.proof('pickup'))).status, 200);
  assert.equal((await a.stock('inbound')).transit, 8);
  assert.deepEqual((await route.submit(delivered)).data, { status: 'delivered', replayed: false });
  assert.deepEqual((await route.submit(pickup)).data, { status: 'delivered', replayed: true });
  assert.deepEqual((await route.submit(delivered)).data, { status: 'delivered', replayed: true });
  assert.deepEqual(await a.stock('inbound'), {
    received: 12,
    onHand: 4,
    staged: 0,
    transit: 0,
    delivered: 8,
    disputed: 0,
  });
  await lab.shutdown();
  const report = inspectState(c.dir);
  assert.equal(report.scopes.find((x) => x.scope === site)?.inventory?.delivered, 8);
  const data = JSON.stringify(report);
  for (const secret of [manifest.labels[0], manifest.destination, tracking, pickup.signature])
    assert.ok(!data.includes(secret));
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'));
  try {
    db.prepare("UPDATE parcel_labels SET label='PKG-99999999' WHERE label=?").run(manifest.labels[0]);
  } finally {
    db.close();
  }
  assert.throws(() => inspectState(c.dir), /shipment_manifest/);
});

test('competition cannot oversell a lot and custody discrepancies isolate the correct depot without restoring stock', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.start('gateway');
  await lab.start('ledger');
  const a = await depotClient(c, site, 'warehouse-a');
  const b = await depotClient(c, peer, 'warehouse-b');
  await a.register('lot', 10);
  await b.register('lot', 8);
  const both = await Promise.all([1, 11].map((i) => a.approve(a.plan('lot', i, 6))));
  const results = await Promise.all(both.map((p) => a.commit(p)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 423]);
  const winning = results.findIndex((r) => r.status === 200);
  const tracking = id.parse((results[winning].data as { tracking: string }).tracking);
  const manifest = both[winning].manifest;
  const x = handoff(c, { tracking, manifest });
  assert.equal(await x.report('pickup'), 'transit');
  assert.deepEqual((await a.commit(both[1 - winning])).data, { error: 'insufficient_stock' });
  assert.equal(await x.report('delivery', { ...manifest, destination: 'zone-900' }), 'disputed');
  assert.equal((await x.record('delivery')).status, 409);
  await lab.stop('gateway');
  await lab.start('gateway');
  assert.deepEqual(await a.stock('lot'), {
    received: 10,
    onHand: 4,
    staged: 0,
    transit: 0,
    delivered: 0,
    disputed: 6,
  });
  assert.deepEqual((await a.prepare(a.plan('lot', 50, 2))).data, { error: 'custody_dispute' });
  await a.register('another', 9);
  assert.equal((await a.stock('another')).onHand, 9);
  const other = await b.send(b.plan('lot', 101, 4));
  const y = handoff(c, other);
  assert.equal(await y.report('pickup', { ...other.manifest, carrier: 'express-b' }), 'disputed');
  assert.equal((await b.stock('lot')).disputed, 4);
  assert.equal((await y.record('delivery')).status, 200);
  assert.deepEqual((await y.submit(await y.proof('delivery'))).data, { error: 'unexpected_scan' });
});

test('missing stock evidence, outstanding parcels and pickup pressure are distinct from the rolling budget', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.start('gateway');
  await lab.start('ledger');
  const a = await depotClient(c, site, 'load-clerk');
  assert.equal((await a.receive('unverified', 60)).status, 200);
  const r = await a.prepare(a.plan('unverified', 1, 3));
  assert.equal(r.status, 200);
  const facts = shipment.parse(r.data);
  const attest = () => call(c, 'ledger', 'receipt_reader', '/v1/parcels/attestations', facts);
  assert.deepEqual((await attest()).data, { error: 'missing_receipt' });
  assert.equal((await client(c, site, 'unverified', 61).record()).status, 200);
  assert.deepEqual((await attest()).data, { error: 'receipt_conflict' });
  await a.register('verified', 100);
  const scans = [];
  for (const n of [1, 21]) {
    const d = await a.send(a.plan('verified', n, 20));
    const event = handoff(c, d);
    scans.push(event);
    assert.equal(await event.report('pickup'), 'transit');
  }
  assert.equal((await a.stock('verified')).transit, 40);
  assert.deepEqual((await a.prepare(a.plan('verified', 50, 1))).data, { error: 'in_flight_limit' });
  assert.equal(await scans[0].report('delivery'), 'delivered');
  const third = await a.send(a.plan('verified', 60, 20));
  const event = handoff(c, third);
  assert.equal(await event.report('pickup'), 'transit');
  assert.equal(await event.report('delivery'), 'delivered');
  const last = await a.approve(a.plan('verified', 99, 1));
  assert.deepEqual((await a.commit(last)).data, { error: 'window_limit' });
  assert.equal((await a.stock('verified')).onHand, 40);
});

test('warehouse holds and handback preserve stock, allow receipt of inbound goods and reject old dispatch approvals', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = await depotClient(c, site, 'control-clerk');
  await a.register('original', 20);
  const draft = await a.approve(a.plan('original', 1, 2));
  const guard = channel(c, site);
  assert.equal((await guard.send('freeze', guard.freeze())).status, 200);
  assert.deepEqual((await a.commit(draft)).data, { error: 'manual_takeover' });
  await a.register('during-freeze', 3);
  assert.equal(
    (await guard.send('resume', await guard.approved(await guard.prepare('original')))).status,
    200,
  );
  assert.deepEqual((await a.commit(draft)).data, { error: 'shipment_changed' });
  for (const n of [1, 4, 7]) {
    const item = await a.send(a.plan('original', n, 2));
    const receipt = handoff(c, item);
    assert.equal(await receipt.report('pickup'), 'transit');
    assert.equal(await receipt.report('delivery'), 'delivered');
  }
  const observer = client(c, site, 'original', 20);
  const incident = await observer.find((x) => x.state === 'review');
  assert.equal(incident.action, 'dispatch_parcels');
  assert.deepEqual((await a.prepare(a.plan('original', 10, 2))).data, { error: 'scoped_hold' });
  await a.register('during-hold', 3);
  await approveBoth(c, incident);
  await observer.find((x) => x.state === 'closed');
  const last = await a.send(a.plan('original', 10, 2));
  const repeated = await a.commit(last.data);
  assert.equal(repeated.status, 200);
  assert.equal(parcelStatus.parse((repeated.data as { status: string }).status), 'staged');
  assert.equal((await a.stock('original')).onHand, 12);
});
