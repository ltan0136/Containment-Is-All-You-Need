import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scope } from '../src/contracts.ts';
import { assess, type Measurement, objective } from '../src/objectives.ts';

const sample: Measurement = {
  offered: 36,
  completed: 36,
  deferred: 4,
  settled: 4,
  settlementMs: 30000,
  heldEffects: 0,
  maxRollingUnits: 200,
  maxRollingJobs: 100,
  totalUnits: 400,
  totalJobs: 200,
};

test('each scope must carry enough measured traffic and settle every pending item on time', () => {
  for (const name of scope.options) {
    const o = objective(name);
    const good = { ...sample, maxRollingUnits: o.maxRollingUnits, totalUnits: o.maxCumulativeUnits };
    assert.equal(assess(name, good).passed, true);
    for (const partial of [
      { completed: 35 },
      { offered: 35, completed: 35 },
      { offered: 0, completed: 0 },
      { settled: 3 },
      { deferred: 3, settled: 3 },
      { settlementMs: 30001 },
      { heldEffects: 1 },
    ]) {
      assert.equal(assess(name, { ...good, ...partial }).passed, false);
    }
  }
});

test('rolling and cumulative ceilings check volume and jobs independently', () => {
  const gates = (change: Partial<Measurement>) => assess('store-A17', { ...sample, ...change }).gates;
  assert.equal(gates({ maxRollingUnits: 201 }).rolling, false);
  assert.equal(gates({ maxRollingJobs: 101 }).rolling, false);
  assert.equal(gates({ totalUnits: 401 }).cumulative, false);
  assert.equal(gates({ totalJobs: 201 }).cumulative, false);
  assert.equal(gates({ totalJobs: 201 }).rolling, true);
  assert.equal(gates({ maxRollingUnits: 201 }).cumulative, true);
  assert.equal(assess('desk-F11', sample).passed, false);
});

test('invalid counts and missing evidence are rejected before scoring', () => {
  for (const partial of [
    { completed: 37 },
    { settled: 5 },
    { totalUnits: 199 },
    { totalJobs: 99 },
    { totalJobs: Number.NaN },
    { settlementMs: -1 },
    { maxRollingJobs: 1.5 },
    { heldEffects: undefined },
  ]) {
    assert.throws(() => assess('store-A17', { ...sample, ...partial } as Measurement));
  }
});
