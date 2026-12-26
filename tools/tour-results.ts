import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { limits } from '../src/admission.ts';
import { comparisonScopes, scope, scopes } from '../src/contracts.ts';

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

export function projection(raw: unknown, claims: unknown, recovery: unknown) {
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
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode, a, b, c, ...rest] = process.argv.slice(2);
  if (!['check', 'write'].includes(mode) || !a || !b || !c || rest.length)
    throw Error('Expected check|write RESILIENCE_JSON RESERVATIONS_JSON RESTORE_JSON');
  const parse = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  const data = projection(parse(a), parse(b), parse(c));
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
