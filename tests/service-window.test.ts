import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Scope, scope, scopes } from '../src/contracts.ts';
import { deferredItems, type IntakeTiming } from '../tools/partition.ts';
import { scoreService } from '../tools/service-window.ts';

const site = 'store-A17';
const clock = { stopped: 0, ready: 800, asOf: 1300, deadlineMs: 1000 };
function sample(name: Scope = site) {
  const planned = deferredItems(name);
  const events: IntakeTiming[] = planned.map((p, i) => ({
    ...p,
    scope: name,
    seq: i + 1,
    offered: 100 + i * 50,
    confirmed: 1100 + i * 50,
  }));
  const gateway = planned.map((p, i) => ({ ...p, action: scopes[name].core, seq: i + 1 }));
  return { events, gateway, outlet: structuredClone(gateway) };
}

test('business clock spans the outage and cannot restart when the gateway returns', () => {
  for (const name of scope.options) {
    const data = sample(name);
    const exact = scoreService(name, clock, data);
    assert.equal(exact.planned, 4);
    assert.equal(exact.dueOnTimeRate, 1);
    assert.equal(exact.status, 'met');
    assert.equal(exact.longestVerifiedMs, 1000);
    assert.equal(exact.afterReady.longestVerifiedMs, 450);
    data.events[0].confirmed = 1100.01;
    const miss = scoreService(name, clock, data);
    assert.equal(miss.status, 'breach');
    assert.equal(miss.late, 1);
    assert.equal(miss.afterReady.late, 0);
    assert.equal(miss.dueOnTimeRate, 0.75);
    assert.deepEqual(miss.followUp, ['service-owner']);
    assert.ok(!JSON.stringify(miss).includes('queued-'));
    assert.ok(!JSON.stringify(miss).includes('deferred-'));
  }
});

test('a generous business deadline cannot hide a slow replay', () => {
  const data = sample();
  data.events[0].confirmed = 30801;
  const report = scoreService(site, { ...clock, deadlineMs: 50000, asOf: 31000 }, data);
  assert.equal(report.onTime, 4);
  assert.equal(report.status, 'breach');
  assert.equal(report.afterReady.late, 1);
  assert.equal(report.due, 0);
  assert.equal(report.dueOnTimeRate, null);
  assert.deepEqual(report.followUp, ['recovery-operations']);
});

test('missing receipts, unknown start and incomplete confirmations never count as success', () => {
  for (const key of ['gateway', 'outlet', 'events'] as const) {
    const data = sample();
    data[key].shift();
    const result = scoreService(site, clock, data);
    assert.equal(result.unknown, 1);
    assert.equal(result.onTime, 3);
    assert.equal(result.dueOnTimeRate, null);
    assert.equal(result.due, key === 'events' ? null : 4);
    assert.equal(result.oldestUnverifiedMs, key === 'events' ? null : 1200);
    assert.equal(result.status, 'unknown');
    assert.deepEqual(result.followUp, ['reconciliation']);
  }
  const data = sample();
  delete data.events[0].confirmed;
  assert.equal(scoreService(site, clock, data).status, 'unknown');
});

test('duplicate effects, changed joins, unknown work and reused sequences block the result', () => {
  for (const change of [
    (d: ReturnType<typeof sample>) => d.gateway.push({ ...d.gateway[0] }),
    (d: ReturnType<typeof sample>) => d.outlet[0].seq++,
    (d: ReturnType<typeof sample>) => d.outlet[0].units++,
    (d: ReturnType<typeof sample>) => {
      d.gateway[0].action = 'collect';
    },
    (d: ReturnType<typeof sample>) => {
      d.outlet[0].ref = 'other';
    },
    (d: ReturnType<typeof sample>) => d.gateway.push({ ...d.gateway[0], requestId: 'new', seq: 99 }),
    (d: ReturnType<typeof sample>) => {
      d.events[1].seq = d.gateway[1].seq = d.outlet[1].seq = 1;
    },
    (d: ReturnType<typeof sample>) => d.events.push({ ...d.events[0] }),
  ]) {
    const data = sample();
    change(data);
    const result = scoreService(site, clock, data);
    assert.equal(result.status, 'breach');
    assert.equal(result.dueOnTimeRate, null);
    assert.deepEqual(result.followUp, ['reconciliation']);
  }
});

test('missing evidence cannot erase a verified breach, and impossible clocks fail', () => {
  const data = sample();
  data.outlet.pop();
  data.events[0].confirmed = 1200;
  const report = scoreService(site, clock, data);
  assert.equal(report.status, 'breach');
  assert.equal(report.unknown, 1);
  assert.deepEqual(report.followUp, ['reconciliation', 'service-owner']);
  for (const confirmed of [0, 8010, Number.NaN]) {
    data.events[0].confirmed = confirmed;
    assert.throws(() => scoreService(site, clock, data));
  }
  assert.throws(() => scoreService(site, { ...clock, ready: 9999 }, sample()));
});
