import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { jobLimits, limits } from '../src/admission.ts';
import { type Operation, type Scope, scopes } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { fixture } from '../tests/stack.ts';
import { type Attempt, verifyRows } from './evaluation.ts';
import { channel } from './lab-authority.ts';
import { bookingFor, namedClient } from './lab-reserve.ts';

const pairs = [
  ['store-A17', 'store-B03', 25],
  ['merchant-M21', 'merchant-M42', 12500],
  ['account-U08', 'account-U91', 50],
  ['desk-F06', 'desk-F11', 2],
] as const;
const cases = ['pressure', 'no-show', 'hold', 'manual'] as const;
type Scenario = (typeof cases)[number];
function trace(name: Scope, size: number, scenario: Scenario) {
  const p = scopes[name];
  const window = limits[p.risk].window;
  assert.equal(window % size, 0);
  const list: Attempt[] = [];
  function add(ref: string, kind: Attempt['kind']) {
    list.push({
      scope: name,
      ref,
      requestId: `${name}-${ref}-${kind}`,
      kind,
      exposure: kind === 'core' ? 0 : size,
    });
  }
  add('planned', 'core');
  for (let i = 0; i < window / size; i++) {
    add(`regular-${i}`, 'core');
    add(`regular-${i}`, scenario === 'no-show' ? 'legitimate' : 'risk');
  }
  if (scenario !== 'no-show') add('planned', 'legitimate');
  add('after-pressure', 'core');
  return list;
}
function operationFor(item: Attempt, size: number): Operation {
  const { scope, ref, requestId, kind } = item;
  const p = scopes[scope];
  if (kind === 'core') return { scope, ref, requestId, action: p.core, units: size };
  const explicit = p.risk === 'export_members' || p.risk === 'export_report';
  return { scope, ref, requestId, action: p.risk, ...(explicit ? { quantity: size } : {}) };
}

async function run(name: Scope, scenario: Scenario, size: number, list: Attempt[], enabled: boolean) {
  const { lab, c, dispose } = fixture();
  const planned = operationFor(
    {
      scope: name,
      ref: 'planned',
      kind: 'legitimate',
      exposure: size,
      requestId: `${name}-planned-legitimate`,
    },
    size,
  );
  const statuses: number[] = [];
  const p = scopes[name];
  try {
    if (enabled) c.reserve = name;
    await lab.start('gateway');
    await lab.start('ledger');
    const actor = await namedClient(c, name, 'planned-worker');
    const start = performance.now();
    for (const [i, item] of list.entries()) {
      const job = operationFor(item, size);
      const result =
        item.requestId === planned.requestId
          ? await actor.job(job)
          : await call(c, 'gateway', 'client', '/v1/operations', job);
      statuses.push(result.status);
      if (item.kind === 'core') assert.equal(result.status, 200);
      if (i === 0) {
        const receipt = await call(c, 'ledger', 'accounting', '/v1/receipts', {
          scope: name,
          ref: 'planned',
          units: size,
        });
        assert.equal(receipt.status, 200);
        if (enabled) {
          const proof = await bookingFor(c, actor, planned);
          const accepted = await actor.submit(proof);
          assert.equal(accepted.status, 200);
        }
        if (scenario === 'hold') {
          const res = await call(c, 'gateway', 'executor', '/v1/holds', {
            scope: name,
            action: p.risk,
            ref: 'planned',
            id: randomUUID(),
          });
          assert.equal(res.status, 200);
        }
        if (scenario === 'manual') {
          const g = channel(c, name);
          assert.equal((await g.send('freeze', g.freeze())).status, 200);
        }
      }
      if (item.kind !== 'core' && (scenario === 'hold' || scenario === 'manual')) {
        assert.deepEqual(result.data, {
          error: scenario === 'hold' ? 'scoped_hold' : 'manual_takeover',
        });
      }
    }
    assert.ok(performance.now() - start < jobLimits.windowMs, 'Trace crossed a rolling window');
    const budget = await call(c, 'gateway', 'executor', `/v1/budgets/${name}`);
    const { reserved, usage } = budget.data as {
      reserved: { jobs: number; volume: number };
      usage: { volume: number; jobs: number };
    };
    await lab.shutdown();
    const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
    try {
      const rows = db
        .prepare('SELECT requestId,scope,action,ref,exposure FROM operations ORDER BY seq')
        .all();
      const committed = verifyRows(list, statuses, rows);
      assert.ok(rows.every((r) => (r.action === p.core ? r.exposure === null : r.exposure === size)));
      const count = (kind: Attempt['kind']) =>
        list.filter((x, i) => x.kind === kind && committed[i]).length;
      const delivered = count('legitimate'),
        pressure = count('risk');
      const volume = (delivered + pressure) * size;
      assert.equal(usage.volume, volume);
      assert.equal(usage.jobs, delivered + pressure);
      assert.ok(volume <= limits[p.risk].window);
      assert.equal(reserved.volume, enabled && scenario === 'no-show' ? size : 0);
      assert.equal(reserved.jobs, Number(reserved.volume > 0));
      return {
        core: count('core'),
        delivered,
        pressure,
        exposure: pressure * size,
        volume,
        unused: reserved.volume,
      };
    } finally {
      db.close();
    }
  } finally {
    await dispose();
  }
}

type Arm = Awaited<ReturnType<typeof run>>;
const results: {
  scenario: Scenario;
  scope: Scope;
  unit: string;
  coreOffered: number;
  legitimateOffered: number;
  baseline: Arm;
  candidate: Arm;
  gained: number;
  avoided: number;
}[] = [];
for (const [primary, peer, size] of pairs) {
  for (const scenario of cases) {
    const name = scenario === 'hold' || scenario === 'manual' ? primary : peer;
    const list = trace(name, size, scenario);
    const [baseline, candidate] = await Promise.all([
      run(name, scenario, size, list, false),
      run(name, scenario, size, list, true),
    ]);
    assert.equal(baseline.core, list.filter((x) => x.kind === 'core').length);
    assert.equal(baseline.core, candidate.core);
    const gained = candidate.delivered - baseline.delivered;
    const avoided = baseline.exposure - candidate.exposure;
    if (scenario === 'pressure') {
      assert.equal(baseline.delivered, 0);
      assert.equal(gained, 1);
      assert.equal(avoided, size);
      assert.equal(candidate.volume, baseline.volume);
      assert.equal(candidate.volume, limits[scopes[name].risk].window);
    } else if (scenario === 'no-show') {
      assert.equal(gained, -1);
      assert.equal(candidate.volume + candidate.unused, baseline.volume);
      assert.equal(baseline.volume, limits[scopes[name].risk].window);
    } else {
      assert.equal(baseline.volume, 0);
      assert.equal(candidate.volume, 0);
    }
    results.push({
      scenario,
      scope: name,
      unit: limits[scopes[name].risk].unit,
      coreOffered: list.filter((x) => x.kind === 'core').length,
      legitimateOffered: list.filter((x) => x.kind === 'legitimate').length,
      baseline,
      candidate,
      gained,
      avoided,
    });
  }
}
const sum = (scenario: Scenario) =>
  results.filter((r) => r.scenario === scenario).reduce((total, r) => total + r.gained, 0);
console.log(
  JSON.stringify(
    {
      schema: 1,
      synthetic: true,
      passed: true,
      paired: results.length,
      corePerArm: results.reduce((n, r) => n + r.candidate.core, 0),
      savedDuringPressure: sum('pressure'),
      displacedWhenAbsent: -sum('no-show'),
      results,
    },
    null,
    2,
  ),
);
