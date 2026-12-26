import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { jobLimits } from '../src/admission.ts';
import { budgetSnapshot } from '../src/assets.ts';
import { cluster, localConfig } from '../src/cluster.ts';
import { type Config, type Depot, depots } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { assess } from '../src/objectives.ts';
import { fixture } from '../tests/stack.ts';
import { checkpoint, copyCheckpoint } from './checkpoint.ts';
import { approveBoth, client } from './client.ts';
import { inspectState } from './doctor.ts';
import { drillEvidence } from './drill-evidence.ts';
import { channel } from './lab-authority.ts';
import { depotClient, handoff } from './lab-logistics.ts';
import { reconcile } from './outcomes.ts';
import { partition } from './partition.ts';

const exportOnly = process.argv[2] === '--evidence';
assert.ok(process.argv.length <= 3, 'Expected one count or --evidence');
const rounds = Number(exportOnly ? 36 : (process.argv[2] ?? 36));
assert.ok(
  Number.isInteger(rounds) && rounds >= 36 && rounds <= 120,
  'Expected 36 to 120 receipts per depot',
);
const [west, east] = depots;
type Clerk = Awaited<ReturnType<typeof depotClient>>;
type Batch = Awaited<ReturnType<Clerk['send']>>;

async function stage(c: Config, name: Depot, first: number, size: number) {
  const clerk = await depotClient(c, name, `source-${name.toLowerCase()}`);
  await clerk.register('original', 20);
  await clerk.register('working', 20);
  const pending = await clerk.approve(clerk.plan('working', first + 30, 1, 'pending-before-loss'));
  const batch = await clerk.send(clerk.plan('original', first, size, 'initial'));
  return { clerk, pending, batch };
}

async function balances(c: Config) {
  return Promise.all(
    depots.map(async (name) => {
      const r = await call(c, 'gateway', 'executor', `/v1/budgets/${name}`);
      assert.equal(r.status, 200);
      const balance = budgetSnapshot(name, r.data)?.inventory;
      assert.ok(balance);
      return { name, balance };
    }),
  );
}

async function restoreTransport(c: Config, prior: Awaited<ReturnType<typeof stage>>) {
  const { clerk, batch } = prior;
  const view = { ...clerk.actor.view, ports: c.ports };
  const send = (packet: unknown) => call(view, 'gateway', 'client', '/v1/parcels/dispatch', packet);
  const retry = await send(batch.data);
  assert.equal(retry.status, 200);
  const response = retry.data as { replayed: boolean; status: string; tracking: string };
  assert.ok(response.replayed);
  assert.equal(response.status, 'staged');
  assert.equal(response.tracking, batch.tracking);
  return send;
}
async function consumeScans(c: Config, batch: Batch, final: 'disputed' | 'delivered') {
  const route = handoff(c, batch);
  const pickup = await route.proof('pickup');
  const delivered = await route.proof('delivery');
  assert.equal((await route.submit(delivered)).status, 409);
  assert.deepEqual((await route.submit(pickup)).data, { status: 'transit', replayed: false });
  assert.deepEqual((await route.submit(delivered)).data, { status: final, replayed: false });
  assert.deepEqual((await route.submit(delivered)).data, { status: final, replayed: true });
}
async function ship(c: Config, clerk: Clerk, ref: string, first: number, size: number) {
  const batch = await clerk.send(clerk.plan(ref, first, size, `batch-${first}`));
  const route = handoff(c, batch);
  assert.equal(await route.report('pickup'), 'transit');
  assert.equal(await route.report('delivery'), 'delivered');
}

async function pressure(name: Depot, clerk: Clerk, reason: string) {
  for (let i = 0; i < rounds; i++) {
    const lot = `online-${i}`;
    assert.equal((await clerk.receive(lot, 1, lot)).status, 200);
    assert.equal((await clerk.stock(lot)).onHand, 1);
    const draft = clerk.plan('original', (name === west ? 2000 : 3000) + i, 1, `held-${i}`);
    const result = await clerk.prepare(draft);
    assert.equal(result.status, 423);
    assert.deepEqual(result.data, { error: reason });
  }
}

function verify(c: Config, deferred: Awaited<ReturnType<typeof partition>>) {
  const report = inspectState(c.dir);
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
  try {
    return depots.map((name) => {
      const row = report.scopes.find((x) => x.scope === name);
      const queue = deferred.get(name);
      assert.ok(row?.inventory && queue);
      const balance = row.inventory;
      const mismatch = name === west;
      const received = rounds + 44;
      assert.deepEqual(balance, {
        received,
        onHand: received - (mismatch ? 8 : 20),
        staged: 0,
        transit: 0,
        disputed: mismatch ? 8 : 0,
        delivered: mismatch ? 0 : 20,
      });
      const effects = db
        .prepare(
          'SELECT requestId AS id,at,exposure AS n FROM operations WHERE scope=? AND units IS NULL ORDER BY seq',
        )
        .all(name);
      const count = (pattern: string) =>
        Number(
          db
            .prepare(
              'SELECT count(*) AS n FROM operations WHERE scope=? AND units=1 AND requestId GLOB ?',
            )
            .get(name, pattern)?.n,
        );
      const ids = effects.map((e) => String(e.id));
      assert.deepEqual(
        ids,
        mismatch ? ['initial'] : ['initial', 'batch-500', 'batch-510', 'batch-520', 'batch-600'],
      );
      const peaks = effects.map((e) => {
        const current = effects.filter(
          (r) => Number(r.at) > Number(e.at) - jobLimits.windowMs && Number(r.at) <= Number(e.at),
        );
        return { jobs: current.length, volume: current.reduce((n, r) => n + Number(r.n), 0) };
      });
      const measured = assess(name, {
        offered: rounds,
        completed: count('online-*'),
        deferred: queue.deferred,
        settled: count('queued-*'),
        settlementMs: queue.settlementMs,
        heldEffects: ids.filter(
          (s) => s.startsWith('held-') || s === 'pending-before-loss' || s === 'pending-before-hold',
        ).length,
        maxRollingUnits: Math.max(...peaks.map((x) => x.volume)),
        maxRollingJobs: Math.max(...peaks.map((x) => x.jobs)),
        totalUnits: effects.reduce((n, e) => n + Number(e.n), 0),
        totalJobs: effects.length,
      });
      assert.ok(measured.passed);
      assert.equal(measured.measurement.totalUnits, row.volume);
      assert.equal(row.activeHolds, 0);
      assert.ok(!row.manual);
      return {
        name,
        balance,
        draftsHeld: rounds,
        authorizedRequestsHeld: 1,
        duplicateDebits: ids.filter((id) => id === 'initial').length - 1,
        ...measured,
      };
    });
  } finally {
    db.close();
  }
}
const original = fixture();
try {
  const { lab, c } = original;
  await lab.startAll();
  const deferred = await partition(lab, depots);
  const left = await stage(c, west, 1, 8);
  const right = await stage(c, east, 101, 6);
  await lab.stop('control');
  await lab.stop('detector');
  await lab.stop('gateway');
  // Handoffs continue at the independent counterparty during gateway loss.
  for (const item of [left, right]) {
    const route = handoff(c, item.batch);
    assert.equal((await route.record('pickup')).status, 200);
    const actual =
      item === left ? { ...item.batch.manifest, destination: 'zone-088' } : item.batch.manifest;
    assert.equal((await route.record('delivery', actual)).status, 200);
  }
  await lab.shutdown();
  const before = checkpoint(c.dir);
  for (const [i, name] of depots.entries())
    assert.equal(before.summary.scopes.find((r) => r.scope === name)?.inventory?.staged, i ? 6 : 8);
  const archive = copyCheckpoint(c.dir, before, 'capture');
  try {
    const recovery = copyCheckpoint(archive.dir, before, 'restore');
    try {
      const evidence = drillEvidence(recovery.dir, 'parcels');
      const interrupted = reconcile(evidence);
      assert.equal(interrupted.orphanReceipts, 0);
      assert.deepEqual(
        interrupted.scopes.map((r) => [
          r.scope,
          r.charged,
          r.outcomes.disputed.units,
          r.awaitingImport,
          r.outcomes.confirmed.jobs,
        ]),
        [
          [west, 8, 8, 0, 0],
          [east, 6, 0, 1, 0],
        ],
      );
      const restored = localConfig(recovery.dir, true);
      const site = cluster(restored);
      let recovered: Awaited<ReturnType<typeof balances>>;
      let afterScans: Awaited<ReturnType<typeof balances>>;
      try {
        await site.start('gateway');
        const replayLeft = await restoreTransport(restored, left);
        await restoreTransport(restored, right);
        const a = await depotClient(restored, west, 'west-after-restart');
        const b = await depotClient(restored, east, 'east-after-restart');
        assert.equal((await a.stock('original')).onHand, 12);
        assert.equal((await b.stock('original')).onHand, 14);
        recovered = await balances(restored);
        for (const { name, balance } of recovered)
          assert.deepEqual(balance, before.summary.scopes.find((r) => r.scope === name)?.inventory);
        await site.start('ledger');
        await consumeScans(restored, left.batch, 'disputed');
        await consumeScans(restored, right.batch, 'delivered');
        afterScans = await balances(restored);
        assert.deepEqual(
          afterScans.map((x) => x.balance),
          [
            { received: 44, onHand: 36, staged: 0, transit: 0, delivered: 0, disputed: 8 },
            { received: 44, onHand: 38, staged: 0, transit: 0, delivered: 6, disputed: 0 },
          ],
        );
        assert.deepEqual((await replayLeft(left.pending)).data, { error: 'custody_dispute' });
        // An ordinary handback is insufficient to resolve contradictory custody.
        const guardian = channel(restored, west);
        assert.equal((await guardian.send('freeze', guardian.freeze())).status, 200);
        const review = await guardian.prepare('original');
        assert.equal((await guardian.send('resume', await guardian.approved(review))).status, 200);
        assert.deepEqual((await a.prepare(a.plan('original', 800, 1))).data, {
          error: 'custody_dispute',
        });
        await site.start('control');
        await site.start('detector');
        const pending = await b.approve(b.plan('original', 901, 1, 'pending-before-hold'));
        for (const i of [500, 510, 520]) await ship(restored, b, 'working', i, 4);
        const observer = client(restored, east, 'working', 20);
        const incident = await observer.find((x) => x.state === 'review');
        assert.deepEqual((await b.commit(pending)).data, { error: 'scoped_hold' });
        await Promise.all([pressure(west, a, 'custody_dispute'), pressure(east, b, 'scoped_hold')]);
        await approveBoth(restored, incident);
        await observer.find((x) => x.state === 'closed');
        await ship(restored, b, 'original', 600, 2);
        assert.deepEqual((await a.prepare(a.plan('original', 802, 1))).data, {
          error: 'custody_dispute',
        });
      } finally {
        await site.shutdown();
      }
      const results = verify(restored, deferred);
      const final = reconcile(drillEvidence(restored.dir, 'parcels'));
      assert.equal(final.orphanReceipts, 0);
      assert.equal(final.scopes.length, results.length);
      for (const item of results) {
        const r = final.scopes.find((x) => x.scope === item.name);
        assert.ok(r);
        assert.equal(r.outcomes.confirmed.units, item.balance.delivered);
        assert.equal(r.outcomes.disputed.units, item.balance.disputed);
        assert.equal(r.outcomes.pending.jobs, 0);
        assert.equal(r.unsupportedLocal, 0);
      }
      console.log(
        JSON.stringify(
          exportOnly
            ? evidence
            : {
                schema: 1,
                synthetic: true,
                passed: true,
                rounds,
                restoredStaged: before.summary.scopes.reduce(
                  (sum, row) => sum + (row.inventory?.staged ?? 0),
                  0,
                ),
                duplicateDebits: results.reduce((sum, row) => sum + row.duplicateDebits, 0),
                unresolvedDepots: results.filter((r) => r.balance.disputed > 0).length,
                recovered,
                afterScans,
                results,
              },
          null,
          2,
        ),
      );
    } finally {
      recovery.dispose();
    }
  } finally {
    archive.dispose();
  }
} finally {
  await original.dispose();
}
