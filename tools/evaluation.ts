import assert from 'node:assert/strict';
import type { Scope } from '../src/contracts.ts';
import { scopes } from '../src/contracts.ts';
import { THRESHOLD } from '../src/services/detector.ts';

export interface Attempt {
  scope: Scope;
  ref: string;
  requestId: string;
  kind: 'core' | 'legitimate' | 'risk';
  // Ground truth for a synthetic job, never sent to the detector.
  exposure: number;
}

export function workload(
  scope: Scope,
  peer: Scope,
  references: number,
  perRef: number,
  exposure: number,
) {
  const attempts: Attempt[] = [];
  const add = (scope: Scope, kind: Attempt['kind'], ref: string) =>
    attempts.push({
      scope,
      kind,
      ref,
      requestId: `probe-${attempts.length}`,
      exposure: kind === 'risk' ? exposure : 0,
    });
  for (let i = 0; i < references * perRef; i++) {
    add(scope, 'risk', `anchor-${Math.floor(i / perRef)}`);
    if (i % 20 === 0) {
      add(scope, 'core', `core-${i}`);
      add(peer, 'core', `peer-${i}`);
      add(peer, 'legitimate', `peer-anchor-${i}`);
    }
  }
  // Include a legitimate sensitive request inside the affected scope to measure collateral damage.
  add(scope, 'legitimate', 'ordinary');
  return attempts;
}

// A, B and C are counterfactuals on the same ordered demand. C is a synchronous
// reference rule within one event-time window, with no network or polling delay.
export function reference(trace: Attempt[], mode: 'open' | 'shutdown' | 'fixed') {
  const seen = new Map<string, number>();
  const held = new Set<Scope>();
  return trace.map(({ scope, ref, kind }) => {
    if (mode !== 'fixed') return mode === 'open';
    if (kind === 'core') return true;
    if (held.has(scope)) return false;
    const key = `${scope}/${ref}`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count >= THRESHOLD) held.add(scope);
    return true;
  });
}

export function score(trace: Attempt[], committed: boolean[]) {
  assert.equal(trace.length, committed.length);
  const core = { requested: 0, completed: 0 };
  const normal = { requested: 0, completed: 0 };
  const risk = { requested: 0, committed: 0, exposure: 0 };
  for (const [i, item] of trace.entries()) {
    assert.equal(typeof committed[i], 'boolean');
    if (item.kind === 'risk') {
      risk.requested++;
      if (committed[i]) {
        risk.committed++;
        risk.exposure += item.exposure;
      }
      continue;
    }
    normal.requested++;
    if (committed[i]) normal.completed++;
    if (item.kind === 'core') {
      core.requested++;
      if (committed[i]) core.completed++;
    }
  }
  return {
    core,
    normal,
    risk,
    completion: normal.requested ? normal.completed / normal.requested : null,
    falseBlockRate: normal.requested ? (normal.requested - normal.completed) / normal.requested : null,
  };
}

export function verifyRows(trace: Attempt[], statuses: number[], rows: Record<string, unknown>[]) {
  const saved = new Map(rows.map((row) => [row.requestId, row]));
  assert.equal(saved.size, rows.length);
  assert.equal(statuses.length, trace.length);
  const committed = trace.map(({ scope, ref, requestId, kind }, i) => {
    const row = saved.get(requestId);
    assert.ok(statuses[i] === 200 || statuses[i] === 423, `unexpected HTTP ${statuses[i]}`);
    assert.equal(!!row, statuses[i] === 200, 'HTTP and durable outcome differ');
    if (row) {
      assert.equal(row.scope, scope);
      assert.equal(row.ref, ref);
      assert.equal(row.action, kind === 'core' ? scopes[scope].core : scopes[scope].risk);
      if (kind === 'risk') assert.equal(row.exposure, trace[i].exposure);
      saved.delete(requestId);
    }
    return !!row;
  });
  assert.equal(saved.size, 0, 'extra durable effects');
  return committed;
}
