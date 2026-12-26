import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { jobLimits } from '../src/admission.ts';
import { reservationMs } from '../src/reservation-proof.ts';
import { arms, compareBusiness, measure, replay } from '../tools/business-compare.ts';
import { domains, jobKey, patterns, referenceKey, trace } from '../tools/business-traces.ts';

const [limits, checked, reserved, combined] = arms;
test('four policies replay identical immutable schedules and conserve every native unit', () => {
  const report = compareBusiness();
  assert.deepEqual(report, compareBusiness());
  assert.equal(report.cases.length, domains.length * patterns.length);
  for (const c of report.cases) {
    assert.deepEqual(
      c.results.map((x) => x.arm),
      arms.map((a) => a.name),
    );
    for (const row of c.results) {
      assert.ok(row.charged <= c.limits.total && row.peak <= c.limits.window);
      assert.ok(row.jobs <= jobLimits.total && row.peakJobs <= jobLimits.window);
      assert.equal(row.charged, row.risk.exposure + row.normal.served);
      assert.equal(row.normal.served + row.normal.lost, row.normal.demand);
      assert.deepEqual(row.peer, c.results[0].peer);
      assert.ok(row.replays > 0);
      assert.equal(row.delta.riskyUnitsAvoided, c.results[0].risk.exposure - row.risk.exposure);
      assert.equal(row.delta.normalUnitsGained, row.normal.served - c.results[0].normal.served);
      if (row.arm === 'business' || row.arm === 'combined') {
        const unit = domains.find((d) => d.target === c.scope)?.size;
        assert.equal(row.risk.exposure, c.pattern === 'skewed' ? unit : 0);
        assert.equal(row.risk.committed, c.pattern === 'skewed' ? 1 : 0);
      }
    }
  }
  assert.doesNotMatch(JSON.stringify(report), /payload|anchor-|requestId|SYNTH-|r-[a-f0-9]{32}/);
});

test('labels cannot change admission and successful retries never add a second debit', () => {
  for (const d of domains) {
    const trial = trace(d, 'mixed');
    const original = structuredClone(trial);
    const actual = measure(trial, limits);
    assert.deepEqual(trial, original);
    assert.ok(actual.risk.committed > 0);
    const relabeled = {
      ...trial,
      attempts: trial.attempts.map((a) => ({ ...a, kind: 'legitimate' as const, exposure: 0 })),
    };
    const twin = measure(relabeled, limits);
    assert.equal(twin.risk.exposure, 0);
    assert.equal(twin.charged, actual.charged);
    assert.equal(twin.jobs, actual.jobs);
    const changed = structuredClone(trial.schedule);
    changed.events[2] = { ...changed.events[2], job: { ...changed.events[2].job, size: 1 } };
    assert.throws(() => replay(changed, combined), /changed request/);
  }
});

test('order balance includes unconfirmed parts across windows and never borrows from a peer', () => {
  const d = domains[0];
  const { schedule } = trace(d, 'skewed');
  const first = schedule.events[1].job;
  const key = referenceKey(first);
  assert.equal(schedule.principal.get(key), 2 * d.size);
  const parts = () =>
    [...replay(schedule, checked).accepted.keys()].filter((id) =>
      schedule.events.some((e) => jobKey(e.job) === id && referenceKey(e.job) === key),
    );
  assert.equal(parts().length, 2);
  schedule.principal.set(key, 2 * d.size - 1);
  assert.equal(parts().length, 1);
  schedule.principal.delete(key);
  assert.equal(parts().length, 0);
});

test('an exact claim cannot override a withdrawal, stale source, changed content or audience', () => {
  for (const d of [domains[1], domains[2]]) {
    const { schedule } = trace(d, 'mixed');
    const { claim } = schedule;
    const key = jobKey(claim);
    const present = () => replay(schedule, combined).accepted.has(key);
    assert.ok(present());
    const source = schedule.sources.get(referenceKey(claim));
    const approval = schedule.approvals.get(key);
    assert.ok(source && approval && claim.selection);
    const recipient = claim.selection.recipients[0];
    schedule.withdrawn.add(`${d.peer}/${recipient}`);
    assert.ok(present());
    schedule.withdrawn.add(`${d.target}/${recipient}`);
    assert.ok(!present());
    schedule.withdrawn.clear();
    source.revision++;
    assert.ok(!present());
    source.revision--;
    source.recipients.shift();
    assert.ok(!present());
    source.recipients.unshift(recipient);
    source.expires = 0;
    assert.ok(!present());
    source.expires = reservationMs;
    approval.ref = 'unrelated';
    assert.ok(!present());
    approval.ref = claim.ref;
    approval.content = '0'.repeat(64);
    assert.ok(!present());
    approval.content = source.content;
    approval.audience = '0'.repeat(64);
    assert.ok(!present());
  }
});

test('a reserved slot displaces ordinary work and an absent claim delays an otherwise on-time job', () => {
  for (const d of domains) {
    const ordinary = trace(d, 'ordinary');
    const base = measure(ordinary, limits);
    const chosen = measure(ordinary, reserved);
    assert.equal(base.planned, 'late');
    assert.equal(chosen.planned, 'on-time');
    assert.equal(base.normal.delayed, chosen.normal.delayed);
    assert.equal(chosen.normal.lost, 0);
    assert.equal(chosen.risk.requested, 0);
    const absent = trace(d, 'absent');
    assert.equal(measure(absent, limits).normal.recoveryMs, 0);
    const cost = measure(absent, combined);
    assert.equal(cost.planned, 'absent');
    assert.equal(cost.normal.delayed, d.size);
    assert.equal(cost.normal.recoveryMs, jobLimits.windowMs);
    const skewed = trace(d, 'skewed');
    assert.equal(measure(skewed, limits).normal.recoveryMs, null);
    assert.equal(measure(skewed, combined).normal.recoveryMs, 0);
  }
});

test('a changed or expired reservation cannot spend the protected share', () => {
  for (const d of domains) {
    const { schedule } = trace(d, 'ordinary');
    const key = jobKey(schedule.claim);
    const changed = structuredClone(schedule);
    changed.claim.ref = 'different';
    assert.ok(!replay(changed, reserved).accepted.has(key));
    const expired = structuredClone(schedule);
    expired.events = expired.events
      .filter((e) => jobKey(e.job) === key)
      .map((e) => ({ ...e, at: reservationMs }));
    assert.ok(!replay(expired, reserved).accepted.has(key));
    assert.ok(replay(expired, limits).accepted.has(key));
  }
});

test('the comparison accepts no external files and does not echo arguments', () => {
  const proc = spawnSync(process.execPath, ['tools/business-compare.ts', 'private-label'], {
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(proc.status, 2);
  assert.equal(proc.stdout, '');
  assert.doesNotMatch(proc.stderr, /private-label/);
});
