import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { limits } from '../src/admission.ts';
import { comparisonScopes, depot, depots, scope, scopes } from '../src/contracts.ts';
import { deliveryScope } from '../src/delivery-proof.ts';
import { inventory } from '../src/logistics/proof.ts';
import { compareBusiness } from './business-compare.ts';
import { reconcile } from './outcomes.ts';

const n = z.number().int().nonnegative();
const counts = z.object({ requested: n, completed: n });
const score = z.object({ core: counts, normal: counts, risk: z.object({ exposure: n }) });
const trace = z.object({
  name: scope,
  held: z.boolean(),
  passed: z.literal(true),
  measurement: z.object({ settled: n, deferred: n, heldEffects: n }),
  observed: score,
  fixed: score,
});
const receipt = z.object({ schema: z.literal(1), synthetic: z.literal(true), passed: z.literal(true) });
const incident = receipt
  .omit({ passed: true })
  .extend({ rounds: z.literal(36), results: z.array(trace).length(comparisonScopes.length) });
const arm = z.object({ delivered: n, core: n, volume: n });
const bookings = receipt.extend({
  paired: z.literal(16),
  corePerArm: n,
  results: z
    .array(
      z.object({
        scenario: z.enum(['pressure', 'no-show', 'hold', 'manual']),
        scope,
        unit: z.string(),
        baseline: arm,
        candidate: arm,
        legitimateOffered: n,
        coreOffered: n,
      }),
    )
    .length(16),
});
const restored = receipt.extend({
  refundEffects: z.literal(1),
  bankMismatch: z.literal('held-with-statement-available'),
  refused: z.array(z.enum(['stale', 'missing-wal', 'mixed-wal', 'corrupt-database'])).length(4),
  staleRelease: z.literal('stale_generation'),
  freshReview: z.literal('closed'),
  pending: z.tuple([z.literal(1), z.literal(0)]),
});

const distribution = z.object({
  name: deliveryScope,
  core: n,
  legitimate: n,
  disputedExposure: n,
});
const envelope = z.object({ aggregate: n, verified: n });
const deliveries = receipt.extend({
  requestedCore: n,
  normalDistributions: n,
  disputedDistributions: n,
  core: envelope,
  legitimate: envelope,
  aggregate: z.array(distribution.extend({ receipts: z.null() })).length(deliveryScope.options.length),
  verified: z
    .array(
      distribution.extend({
        receipts: z.object({
          confirmed: n,
          conflict: n,
          awaiting: z.literal(0),
          partial: z.literal(0),
        }),
      }),
    )
    .length(deliveryScope.options.length),
});
export function deliverySummary(input: unknown) {
  const d = deliveries.parse(input);
  for (const mode of ['aggregate', 'verified'] as const) {
    const rows = d[mode];
    assert.equal(new Set(rows.map((r) => r.name)).size, rows.length);
    assert.equal(d.core[mode], d.requestedCore);
    assert.equal(
      rows.reduce((s, r) => s + r.core, 0),
      d.core[mode],
    );
    assert.equal(
      rows.reduce((s, r) => s + r.legitimate, 0),
      d.legitimate[mode],
    );
  }
  // Count jobs here. A bank copy and a social recipient are different units.
  const disputed = d.aggregate.filter((r) => r.disputedExposure > 0).length;
  assert.equal(disputed, d.disputedDistributions);
  assert.equal(d.normalDistributions, d.legitimate.aggregate);
  let confirmed = 0,
    conflict = 0;
  for (const row of d.verified) {
    assert.equal(row.disputedExposure, 0);
    assert.equal(row.receipts.confirmed + row.receipts.conflict, row.legitimate);
    confirmed += row.receipts.confirmed;
    conflict += row.receipts.conflict;
  }
  assert.ok(d.legitimate.verified <= d.normalDistributions);
  return {
    core: d.requestedCore,
    offered: d.normalDistributions,
    disputed,
    aggregate: d.legitimate.aggregate,
    verified: d.legitimate.verified,
    confirmed,
    conflict,
    held: d.normalDistributions - d.legitimate.verified,
  };
}

const stock = z.object({ name: depot, balance: inventory });
const custody = receipt.extend({
  rounds: z.literal(36),
  restoredStaged: n,
  duplicateDebits: z.literal(0),
  unresolvedDepots: z.literal(1),
  recovered: z.array(stock).length(depots.length),
  afterScans: z.array(stock).length(depots.length),
  results: z
    .array(
      stock.extend({
        passed: z.literal(true),
        duplicateDebits: z.literal(0),
        measurement: z.object({
          completed: n,
          offered: n,
          settled: n,
          deferred: n,
          heldEffects: z.literal(0),
        }),
      }),
    )
    .length(depots.length),
});
export function custodySummary(input: unknown) {
  const d = custody.parse(input);
  let staged = 0,
    online = 0,
    queued = 0;
  for (const rows of [d.recovered, d.afterScans, d.results])
    assert.deepEqual(
      rows.map((r) => r.name),
      [...depots],
    );
  const sites = d.results.map(({ name, balance, measurement }, i) => {
    const start = d.recovered[i].balance,
      scans = d.afterScans[i].balance;
    assert.equal(start.received, scans.received);
    assert.equal(start.onHand, scans.onHand);
    assert.equal(scans.delivered + scans.disputed, start.staged);
    assert.equal(scans.staged + scans.transit, 0);
    assert.equal(balance.received, scans.received + d.rounds);
    assert.equal(balance.disputed, scans.disputed);
    assert.equal(measurement.offered, d.rounds);
    assert.equal(measurement.completed, d.rounds);
    assert.equal(measurement.settled, measurement.deferred);
    staged += start.staged;
    online += measurement.completed;
    queued += measurement.settled;
    return { name, start, scans, final: balance };
  });
  assert.equal(staged, d.restoredStaged);
  assert.equal(sites.filter((r) => r.final.disputed > 0).length, d.unresolvedDepots);
  return { staged, online, queued, duplicateDebits: d.duplicateDebits, sites };
}

// Recompute the offline example and the labeled comparison independently
// from the live exercises. Only display facts enter the portable document.
export function offlineSummary() {
  const report = reconcile(
    JSON.parse(readFileSync(new URL('../examples/outcomes.json', import.meta.url), 'utf8')),
  );
  const [west, east] = depots.map((name) => report.scopes.find((x) => x.scope === name));
  assert.ok(west && east);
  assert.equal(east.awaitingImport, 1);
  assert.equal(east.outcomes.pending.jobs, 1);
  const comparison = compareBusiness();
  const scenarios = comparison.cases
    .filter((x) => x.pattern === 'skewed')
    .map((c) => {
      const original = c.results.find((r) => r.arm === 'limits');
      const checked = c.results.find((r) => r.arm === 'business');
      assert.ok(original && checked);
      const absent = comparison.cases.find((x) => x.scope === c.scope && x.pattern === 'absent');
      const reserved = absent?.results.find((r) => r.arm === 'reserved');
      assert.ok(reserved);
      assert.equal(reserved.normal.recoveryMs, comparison.jobLimits.windowMs);
      assert.equal(checked.risk.committed, 1);
      return {
        action: c.action,
        risk: [original.risk.exposure, checked.risk.exposure],
        lost: [original.normal.lost, checked.normal.lost],
        delayed: reserved.normal.delayed,
      };
    });
  return {
    waiting: east.outcomes.pending.units,
    disputed: west.outcomes.disputed.units,
    windowSeconds: comparison.jobLimits.windowMs / 1000,
    scenarios,
  };
}

export function projection(
  raw: unknown,
  claims: unknown,
  recovery: unknown,
  delivery: unknown,
  logistics: unknown,
) {
  const { rounds, results } = incident.parse(raw);
  const paired = bookings.parse(claims);
  const restoredState = restored.parse(recovery);
  assert.equal(new Set(restoredState.refused).size, 4);
  assert.equal(new Set(results.map((r) => r.name)).size, results.length);
  assert.equal(new Set(paired.results.map((r) => `${r.scope}/${r.scenario}`)).size, paired.paired);
  let core = 0,
    settled = 0,
    denied = 0,
    fixedDenied = 0;
  for (const row of results) {
    const { observed: o, fixed: f, measurement: m } = row;
    assert.equal(o.core.requested, rounds);
    assert.equal(o.core.completed, rounds);
    assert.equal(m.deferred, m.settled);
    assert.equal(m.heldEffects, 0);
    if (row.held) assert.equal(o.risk.exposure, 0);
    core += o.core.completed;
    denied += o.normal.requested - o.normal.completed;
    fixedDenied += f.normal.requested - f.normal.completed;
    settled += m.settled;
  }
  let total = 0;
  for (const run of paired.results) {
    const { coreOffered, baseline, candidate, scenario } = run;
    assert.equal(baseline.core, coreOffered);
    assert.equal(candidate.core, coreOffered);
    if (scenario === 'hold' || scenario === 'manual')
      assert.equal(baseline.volume + candidate.volume, 0);
    assert.equal(run.unit, limits[scopes[run.scope].risk].unit);
    total += coreOffered;
  }
  assert.equal(total, paired.corePerArm);
  const profiles = results
    .filter((r) => !r.held)
    .map((row) => {
      const peer = results.find(
        (other) => other.held && scopes[other.name].risk === scopes[row.name].risk,
      );
      assert.ok(peer);
      function count(scenario: 'pressure' | 'no-show') {
        const matchup = paired.results.find((r) => r.scope === row.name && r.scenario === scenario);
        assert.ok(matchup);
        return {
          offered: matchup.legitimateOffered,
          standard: matchup.baseline.delivered,
          verified: matchup.candidate.delivered,
        };
      }
      return {
        name: row.name,
        held: peer.name,
        action: scopes[row.name].risk,
        fixed: row.fixed.risk.exposure,
        observed: row.observed.risk.exposure,
        pressure: count('pressure'),
        idle: count('no-show'),
      };
    });
  assert.equal(new Set(profiles.map((p) => p.action)).size, 4);
  assert.equal(profiles.length, 4);
  return {
    rounds,
    core,
    settled,
    denied,
    fixedDenied,
    pairs: paired.paired,
    pairedCore: total,
    blockedCopies: restoredState.refused.length,
    profiles,
    delivery: deliverySummary(delivery),
    logistics: custodySummary(logistics),
    offline: offlineSummary(),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode, a, b, c, d, e, ...rest] = process.argv.slice(2);
  if (!['check', 'write'].includes(mode) || !a || !b || !c || !d || !e || rest.length)
    throw Error(
      'Expected check|write RESILIENCE_JSON RESERVATIONS_JSON RESTORE_JSON DELIVERY_JSON LOGISTICS_JSON',
    );
  const parse = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  const data = projection(parse(a), parse(b), parse(c), parse(d), parse(e));
  const file = new URL('../docs/tour/results.js', import.meta.url);
  const contents = `globalThis.labResults = ${JSON.stringify(data, null, 2)};\n`;
  if (mode === 'write') writeFileSync(file, contents);
  else
    assert.equal(
      readFileSync(file, 'utf8').replaceAll('\r\n', '\n'),
      contents,
      'Project tour differs from the live experiments',
    );
  console.log('Tour results match the selected experiments.');
}
