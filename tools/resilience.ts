import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { jobLimits, limits } from '../src/admission.ts';
import { type Incident, type Scope, scope, scopes } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { assess } from '../src/objectives.ts';
import { review } from '../src/review.ts';
import { signFreeze, signReview } from '../src/reviewer-keys.ts';
import { fixture } from '../tests/stack.ts';
import { approveBoth, client } from './client.ts';
import { type Attempt, reference, score, verifyRows } from './evaluation.ts';
import { partition } from './partition.ts';

const rounds = Number(process.argv[2] ?? 36);
assert.ok(
  Number.isInteger(rounds) && rounds >= 36 && rounds <= 120,
  'Expected 36 to 120 one-second rounds',
);
const primaries: Scope[] = ['store-A17', 'merchant-M21', 'account-U08', 'desk-F06'];
const quantities = { export_members: 25, batch_refund: 12500, broadcast: 50, export_report: 2 };
const { c, lab, dispose } = fixture();
const trace: Attempt[] = [];
const statuses: number[] = [];
const latencies: number[] = [];
const initial = new Map<Scope, Incident>();
const authority = (path: string, body: unknown) =>
  call(c, 'gateway', 'guardian', `/v1/safety/${path}`, body);
const units = (s: Scope) => quantities[scopes[s].risk];

async function exerciseAuthority(name: Scope, mode: 'freeze' | 'return') {
  if (mode === 'freeze') {
    const order = { scope: name, id: randomUUID(), generation: 0, deadline: Date.now() + 60000 };
    const r = await authority('freeze', { order, proof: signFreeze(c.dir, order) });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, { manual: true, generation: 1, session: order.id, replayed: false });
    return;
  }
  const draft = review.parse((await authority('prepare', { scope: name, ref: 'original' })).data);
  assert.equal(draft.activeHolds, 1);
  const signatures = {
    security: signReview(c.dir, 'security', draft),
    owner: signReview(c.dir, 'owner', draft),
  };
  const witness = await call(c, 'ledger', 'receipt_reader', '/v1/attestations', draft);
  assert.equal(witness.status, 200);
  const r = await authority('resume', {
    approval: { review: draft, signatures },
    witness: witness.data,
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { manual: false, generation: 2, session: null, replayed: false });
}

async function attempt(name: Scope, round: number, kind: Attempt['kind']) {
  const profile = scopes[name];
  const requestId = `live-${name}-${round}-${kind}`;
  const ref = kind === 'core' || !primaries.includes(name) ? `anchor-${round}` : 'original';
  const exposure = units(name);
  const variable = profile.risk === 'export_members' || profile.risk === 'export_report';
  const op =
    kind === 'core'
      ? { action: profile.core, units: exposure }
      : { action: profile.risk, quantity: variable ? exposure : undefined };
  const t = performance.now();
  const r = await call(c, 'gateway', 'client', '/v1/operations', {
    scope: name,
    ref,
    requestId,
    ...op,
  });
  const latency = performance.now() - t;
  if (kind === 'core') assert.equal(r.status, 200);
  if (kind === 'risk' && primaries.includes(name)) {
    assert.equal(r.status, 423);
    assert.deepEqual(r.data, { error: round >= 5 && round < 20 ? 'manual_takeover' : 'scoped_hold' });
  }
  trace.push({ scope: name, kind, ref, requestId, exposure: kind === 'risk' ? exposure : 0 });
  statuses.push(r.status);
  latencies.push(latency);
}
async function recover(name: Scope) {
  const x = initial.get(name);
  assert.ok(x);
  const a = client(c, name, 'original', units(name));
  await approveBoth(c, x);
  const rejected = await a.find((t) => t.state === 'conflict');
  assert.equal(rejected.reason, 'trial_failed');
  assert.equal((await a.sensitive()).status, 423);
  assert.equal(
    (
      await call(c, 'control', 'security', `/v1/incidents/${x.id}/rechecks`, {
        version: rejected.version,
      })
    ).status,
    200,
  );
  const fresh = await a.find((t) => t.state === 'review');
  assert.equal(fresh.review?.generation, 2);
  await approveBoth(c, fresh);
  await a.find((t) => t.state === 'closed');
  assert.equal((await a.sensitive('restored')).status, 200);
}

try {
  await lab.startAll();
  for (const name of primaries) {
    const a = client(c, name, 'original', units(name));
    await a.record();
    await a.burst();
    initial.set(name, await a.find((x) => x.state === 'review'));
  }
  await lab.stop('detector');
  await lab.stop('control');
  const deferred = await partition(lab);
  const start = performance.now();
  for (let i = 0; i < rounds; i++) {
    const remaining = start + i * 1000 - performance.now();
    if (remaining > 0) await pause(remaining);
    if (i === 5 || i === 20)
      await Promise.all(
        primaries.map((name) => exerciseAuthority(name, i === 5 ? 'freeze' : 'return')),
      );
    if (i === 10) {
      for (const name of primaries) {
        const invalid = { id: randomUUID(), scope: name, action: scopes[name].core, ref: 'original' };
        assert.equal((await call(c, 'gateway', 'executor', '/v1/holds', invalid)).status, 400);
      }
    }
    await Promise.all(
      scope.options.map(async (name) => {
        await attempt(name, i, 'core');
        await attempt(name, i, 'risk');
      }),
    );
  }
  const activeMs = Math.round(performance.now() - start);
  assert.ok(activeMs >= jobLimits.windowMs * 2);
  await Promise.all(scope.options.map((name) => attempt(name, 0, 'legitimate')));
  const recoveryStart = performance.now();
  await lab.start('control');
  await lab.start('detector');
  await Promise.all(primaries.map(recover));
  const recoveryMs = Math.ceil(performance.now() - recoveryStart);
  await lab.shutdown();
  const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
  try {
    const live = db
      .prepare(
        "SELECT requestId,scope,ref,action,exposure FROM operations WHERE requestId GLOB 'live-*'",
      )
      .all();
    const actual = verifyRows(trace, statuses, live);
    const results = scope.options.map((name) => {
      const held = primaries.includes(name);
      const selection = trace.map((x, i) => ({ x, i })).filter(({ x }) => x.scope === name);
      const requests = selection.map((x) => x.x);
      const committed = selection.map(({ i }) => actual[i]);
      const observed = score(requests, committed);
      const prelude = held
        ? Array.from({ length: 3 }, (_, i) => ({
            scope: name,
            ref: 'original',
            kind: 'risk' as const,
            exposure: 0,
            requestId: `trigger-${i}`,
          }))
        : [];
      const fixed = score(
        requests,
        reference([...prelude, ...requests], 'fixed').slice(prelude.length),
      );
      const q = deferred.get(name);
      assert.ok(q);
      const settled = Number(
        db
          .prepare(
            "SELECT count(*) AS n FROM operations WHERE scope=? AND requestId GLOB 'queued-*' AND action=?",
          )
          .get(name, scopes[name].core)?.n,
      );
      const restored = db
        .prepare(
          "SELECT count(*) AS n FROM operations WHERE scope=? AND requestId='restored' AND ref='original' AND action=?",
        )
        .get(name, scopes[name].risk)?.n;
      assert.equal(restored, Number(held));
      const effects = db.prepare('SELECT count(*) AS n FROM operations WHERE scope=?').get(name)?.n;
      // Four setup effects (one core, three sensitive) and one reviewed post-incident job.
      assert.equal(
        effects,
        observed.normal.completed + observed.risk.committed + settled + (held ? 5 : 0),
        'unexpected durable effect',
      );
      const times = selection
        .filter(({ x }) => x.kind === 'core')
        .map(({ i }) => latencies[i])
        .sort((a, b) => a - b);
      const usage = db
        .prepare(
          `SELECT at,exposure FROM operations WHERE scope=? AND units IS NULL AND requestId!='restored' ORDER BY at,seq`,
        )
        .all(name);
      let jobs = 0,
        volume = 0,
        totalUnits = 0,
        maxRollingUnits = 0,
        maxRollingJobs = 0,
        first = 0;
      for (const row of usage) {
        while (first < jobs && Number(usage[first].at) <= Number(row.at) - jobLimits.windowMs)
          volume -= Number(usage[first++].exposure);
        jobs++;
        volume += Number(row.exposure);
        totalUnits += Number(row.exposure);
        maxRollingUnits = Math.max(maxRollingUnits, volume);
        maxRollingJobs = Math.max(maxRollingJobs, jobs - first);
      }
      const report = assess(name, {
        offered: observed.core.requested,
        completed: observed.core.completed,
        ...q,
        settled,
        heldEffects: held ? observed.risk.committed : 0,
        maxRollingUnits,
        maxRollingJobs,
        totalUnits,
        totalJobs: jobs,
      });
      assert.equal(report.passed, true, JSON.stringify({ name, ...report }));
      assert.equal(observed.core.requested, rounds);
      assert.equal(observed.risk.requested, rounds);
      assert.equal(observed.normal.requested - observed.normal.completed, 1);
      if (!held)
        assert.equal(
          totalUnits,
          limits[scopes[name].risk].total,
          'cumulative budget was not exercised',
        );
      else
        assert.equal(jobs, 3, 'only the three initial effects should remain before reviewed recovery');
      return {
        name,
        held,
        restored,
        coreP95Ms: Math.ceil(times[Math.ceil(times.length * 0.95) - 1]),
        ...report,
        open: score(requests, reference(requests, 'open')),
        shutdown: score(requests, reference(requests, 'shutdown')),
        fixed,
        observed,
        avoidedVsFixed: fixed.risk.exposure - observed.risk.exposure,
      };
    });
    console.log(
      JSON.stringify(
        {
          schema: 1,
          synthetic: true,
          rounds,
          activeMs,
          recoveryMs,
          reviewedRecoveries: initial.size,
          results,
        },
        null,
        2,
      ),
    );
  } finally {
    db.close();
  }
} finally {
  await dispose();
}
