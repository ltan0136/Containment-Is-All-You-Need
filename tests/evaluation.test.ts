import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reference, score, verifyRows, workload } from '../tools/evaluation.ts';

test('identical demand distinguishes exposure, collateral denial and core service', () => {
  const t = workload('store-A17', 'store-B03', 1, 5, 10);
  const a = score(t, reference(t, 'open'));
  const b = score(t, reference(t, 'shutdown'));
  const c = score(t, reference(t, 'fixed'));
  assert.equal(a.risk.exposure, 50);
  assert.equal(b.normal.completed, 0);
  assert.equal(b.risk.exposure, 0);
  assert.equal(c.risk.exposure, 30);
  assert.deepEqual(c.core, { requested: 2, completed: 2 });
  assert.equal(c.falseBlockRate, 1 / 4);
  assert.equal(score([], []).completion, null);
  const spread = workload('store-A17', 'store-B03', 5, 2, 1);
  assert.equal(score(spread, reference(spread, 'fixed')).risk.committed, 10);
});

test('durable cross-check rejects invisible writes, mismatched rows and unknown statuses', () => {
  const [first] = workload('store-A17', 'store-B03', 1, 1, 1);
  const row = { ...first, action: 'export_members' };
  assert.deepEqual(verifyRows([first], [200], [row]), [true]);
  assert.throws(() => verifyRows([first], [200], []));
  assert.throws(() => verifyRows([first], [423], [row]));
  assert.throws(() => verifyRows([first], [500], []));
  assert.throws(() => verifyRows([first], [200], [{ ...row, scope: 'store-B03' }]));
  assert.throws(() => verifyRows([first], [200], [row, row]));
});
