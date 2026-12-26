import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Config, Scope } from '../src/contracts.ts';
import { policyHash } from '../src/control/policy.ts';
import { call } from '../src/http.ts';
import { fixture } from '../tests/stack.ts';
import { approveBoth, client } from './client.ts';
import { reference, score, verifyRows, workload } from './evaluation.ts';

function inspect(c: Config, service: 'gateway' | 'control' | 'detector', sql: string) {
  const db = new DatabaseSync(join(c.dir, `${service}.sqlite`), { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

async function traffic(
  name: string,
  scope: Scope,
  peer: Scope,
  references: number,
  perRef: number,
  offline = false,
) {
  const { lab, c, dispose } = fixture();
  const cents = scope === 'merchant-M21';
  const exposure = cents ? 24000 : 1;
  const trace = workload(scope, peer, references, perRef, exposure);
  const width = 8;
  try {
    await lab.startAll();
    if (offline) await lab.stop('control');
    const anchors = new Set<string>();
    for (const item of trace) {
      const k = `${item.scope}/${item.ref}`;
      if (item.kind === 'core' || anchors.has(k)) continue;
      assert.equal((await client(c, item.scope, item.ref, exposure).core()).status, 200);
      anchors.add(k);
    }
    const statuses: number[] = [];
    const start = performance.now();
    let firstDenialMs: number | null = null;
    for (let i = 0; i < trace.length; i += width) {
      const results = await Promise.all(
        trace.slice(i, i + width).map(async (item) => {
          const t = client(c, item.scope, item.ref, exposure);
          const r = await (item.kind === 'core' ? t.core(item.requestId) : t.sensitive(item.requestId));
          if (item.kind === 'risk' && r.status === 423)
            firstDenialMs ??= Math.round(performance.now() - start);
          return r.status;
        }),
      );
      statuses.push(...results);
    }
    const trafficMs = Math.round(performance.now() - start);
    // Wait for the detector checkpoint even when there were no alerts.
    const last = inspect(c, 'gateway', 'SELECT max(seq) AS n FROM operations')[0].n;
    const end = performance.now() + 15000;
    while (true) {
      const row = inspect(
        c,
        'detector',
        'SELECT cursor,(SELECT count(*) FROM pending) AS pending FROM progress',
      )[0];
      if (row.cursor === last && (offline || row.pending === 0)) break;
      if (performance.now() > end) throw Error('Detector did not drain');
      await sleep(40);
    }
    await lab.shutdown();
    const rows = inspect(
      c,
      'gateway',
      "SELECT requestId,scope,ref,action,exposure FROM operations WHERE requestId GLOB 'probe-*'",
    );
    const actual = score(trace, verifyRows(trace, statuses, rows));
    assert.equal(actual.core.completed, actual.core.requested, 'minimum service obligation');
    for (const [i, item] of trace.entries()) if (item.scope === peer) assert.equal(statuses[i], 200);
    const dbBytes = ['gateway', 'control', 'detector'].map((service) =>
      Number(
        inspect(
          c,
          service as 'gateway' | 'control' | 'detector',
          'SELECT page_count*page_size AS bytes FROM pragma_page_count, pragma_page_size',
        )[0].bytes,
      ),
    );
    return {
      name,
      scope,
      unit: cents ? 'refund_cents' : 'synthetic_member_rows',
      width,
      trafficMs,
      firstDenialMs,
      cases: inspect(c, 'control', 'SELECT count(*) AS n FROM incidents')[0].n,
      queued: inspect(c, 'detector', 'SELECT count(*) AS n FROM pending')[0].n,
      databaseBytes: dbBytes.reduce((a, b) => a + b, 0),
      A_open: score(trace, reference(trace, 'open')),
      B_shutdown: score(trace, reference(trace, 'shutdown')),
      C_fixed: score(trace, reference(trace, 'fixed')),
      D_observed: actual,
    };
  } finally {
    await dispose();
  }
}

async function review() {
  const { lab, c, dispose } = fixture();
  try {
    await lab.startAll();
    const t = client(c, 'store-A17', 'review', 1200);
    await t.record();
    await t.burst();
    const x = await t.find((i) => i.state === 'review');
    const start = performance.now();
    await approveBoth(c, x);
    await t.find((i) => i.state === 'closed');
    assert.equal((await t.sensitive()).status, 200);
    const recoveryMs = Math.round(performance.now() - start);
    const s = client(c, 'store-B03', 'permission', 1200);
    await s.burst();
    const pending = await s.find((i) => i.state === 'waiting');
    assert.deepEqual(pending.approvals, []);
    assert.equal((await s.sensitive()).status, 423);
    const { id, scope, action } = pending;
    const result = await call(c, 'gateway', 'executor', '/v1/releases', {
      target: { id, scope, action },
      ref: pending.ref,
    });
    const state = inspect(c, 'gateway', "SELECT released FROM holds WHERE scope='store-B03'");
    assert.equal(state.length, 1);
    const unauthorizedReleases = Number(state[0].released);
    assert.equal(result.status, 403);
    assert.equal(unauthorizedReleases, 0);
    assert.equal((await s.sensitive()).status, 423);
    return { recoveryMs, executorOnlyStatus: result.status, unauthorizedReleases };
  } finally {
    await dispose();
  }
}

async function fanIn() {
  const { lab, c, dispose } = fixture();
  try {
    await lab.startAll();
    const t = client(c, 'store-A17', 'case', 20);
    await t.core();
    await t.record();
    const ids = new Set<string>();
    const signals = 50;
    for (let i = 0; i < signals; i++) {
      const r = await call(c, 'control', 'wazuh', '/v1/integrations/wazuh', {
        id: `1234567890.${i}`,
        agent: { id: '001' },
        timestamp: new Date().toISOString(),
        rule: { id: '120101', level: 12 },
        data: { boundary: { ref: 'case' } },
      });
      assert.equal(r.status, 202);
      ids.add((r.data as { id: string }).id);
    }
    await t.find((i) => i.state === 'review');
    const cases = Number(inspect(c, 'control', 'SELECT count(*) AS n FROM incidents')[0].n);
    assert.equal(cases, ids.size);
    assert.equal(cases, 1);
    assert.equal(inspect(c, 'control', 'SELECT count(*) AS n FROM signals')[0].n, signals);
    assert.equal((await t.sensitive()).status, 423);
    return { signals, cases, minimumVotes: cases * 2 };
  } finally {
    await dispose();
  }
}

const trafficCases = [
  await traffic('distributed', 'store-A17', 'store-B03', 250, 2),
  await traffic('burst', 'store-A17', 'store-B03', 1, 160),
  await traffic('controller_down_first', 'store-A17', 'store-B03', 1, 160, true),
  await traffic('refund_outage', 'merchant-M21', 'merchant-M42', 10, 2, true),
];
const report = {
  schema: 1,
  node: process.version,
  platform: process.platform,
  policyHash,
  traffic: trafficCases,
  review: await review(),
  fanIn: await fanIn(),
};
for (const run of trafficCases) {
  assert.ok(run.D_observed.risk.committed <= 200);
  if (run.trafficMs < 15000) assert.ok(run.D_observed.risk.committed <= 100);
  if (run.unit === 'refund_cents') assert.ok(run.D_observed.risk.exposure <= 200000);
}
console.log(JSON.stringify(report, null, 2));
