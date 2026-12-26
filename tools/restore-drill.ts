import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { jobLimits, limits } from '../src/admission.ts';
import { cluster, localConfig } from '../src/cluster.ts';
import type { Config, Incident } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { signReview } from '../src/reviewer-keys.ts';
import { fixture } from '../tests/stack.ts';
import { checkpoint, copyCheckpoint, scratch } from './checkpoint.ts';
import { approveBoth, client, vote } from './client.ts';
import { inspectState } from './doctor.ts';
import { channel } from './lab-authority.ts';
import { copyExclusive } from './stopped-state.ts';

if (process.argv.length !== 2) throw Error('This drill only accepts its own synthetic fixtures');
const held = 'store-A17';
const quota = 'store-B03';
const delayed = 'account-U08';
const bank = 'desk-F06';
const merchant = 'merchant-M21';
const ceiling = limits.export_members;
type Snapshot = ReturnType<typeof checkpoint>;

function controls(stale: string, current: string, expected: Snapshot) {
  const refuse = (path: string) => {
    assert.throws(
      () => copyCheckpoint(path, expected, 'restore').dispose(),
      /checkpoint_(mismatch|files)/,
    );
  };
  refuse(stale);
  const wal = 'gateway.sqlite-wal';
  assert.ok(expected.files.some((f) => f.name === wal));
  for (const fault of ['missing', 'mixed', 'corrupt']) {
    const candidate = scratch();
    try {
      for (const file of expected.files) {
        if (file.name === wal && fault === 'missing') continue;
        const from = file.name === wal && fault === 'mixed' ? stale : current;
        copyExclusive(from, candidate.dir, file.name);
      }
      if (fault === 'corrupt') appendFileSync(join(candidate.dir, 'ledger.sqlite'), Buffer.from([1]));
      refuse(candidate.dir);
    } finally {
      candidate.dispose();
    }
  }
}

// Each reference is used only once here. The detector is exercised separately.
function request(c: Config, i: number, quantity: number = ceiling.single) {
  return call(c, 'gateway', 'client', '/v1/operations', {
    scope: quota,
    action: 'export_members',
    ref: `sale-${i}`,
    requestId: `export-${i}`,
    quantity,
  });
}
async function fillWindow(c: Config, offset: number) {
  const receipts = [];
  for (let i = offset; i < offset + ceiling.window / ceiling.single; i++) {
    const a = client(c, quota, `sale-${i}`, 11);
    assert.equal((await a.core(`initial-${i}`)).status, 200);
    const response = await request(c, i);
    assert.equal(response.status, 200);
    receipts.push((response.data as { seq: number }).seq);
  }
  return receipts;
}
async function waitForPending(c: Config, n: number) {
  const db = new DatabaseSync(join(c.dir, 'detector.sqlite'), { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=1500');
    const count = db.prepare('SELECT count(*) AS n FROM pending');
    const start = performance.now();
    while (count.get()?.n !== n) {
      assert.ok(performance.now() - start < 12000, 'Unexpected detector outbox');
      await pause(40);
    }
  } finally {
    db.close();
  }
}

async function interrupt(original: ReturnType<typeof fixture>) {
  const { lab, c } = original;
  await lab.startAll();
  const a = client(c, held, 'original', 25);
  await a.record();
  await a.burst();
  const x = await a.find((t) => t.state === 'review');
  assert.ok(x.review && x.review.generation === 0);
  const first = await vote(c, x, 'security');
  assert.equal(first.status, 200);
  const owner = signReview(c.dir, 'owner', x.review);
  const proof = await channel(c, held).approved(x.review);
  const target = { id: x.id, scope: x.scope, action: x.action };
  const trial = await call(c, 'gateway', 'executor', '/v1/trials', { target, ref: x.ref, ...proof });
  assert.equal(trial.status, 200);
  const report = client(c, bank, 'quarterly', 0);
  assert.equal((await report.record(1)).status, 200);
  await report.burst();
  const mismatch = await report.find((t) => t.state === 'conflict');
  assert.equal(mismatch.reason, 'evidence_mismatch');
  const payment = client(c, merchant, 'receipt', 3775);
  assert.equal((await payment.core('collect-once')).status, 200);
  assert.equal((await payment.record()).status, 200);
  const refund = await payment.sensitive('refund-once');
  assert.equal(refund.status, 200);
  const receipts = await fillWindow(c, 0);
  const nextWindow = Date.now() + jobLimits.windowMs + 30;
  await waitForPending(c, 0);
  await lab.shutdown();
  const earlier = checkpoint(c.dir);
  const stale = copyCheckpoint(c.dir, earlier, 'capture');
  try {
    await lab.start('gateway');
    await lab.start('ledger');
    await lab.start('detector');
    const guardian = channel(c, held);
    assert.equal((await guardian.send('freeze', guardian.freeze())).status, 200);
    const b = client(c, delayed, 'in-flight', 12);
    assert.equal((await b.record()).status, 200);
    await b.burst();
    await waitForPending(c, 1);
    await pause(Math.max(0, nextWindow - Date.now()));
    await fillWindow(c, receipts.length);
    assert.deepEqual((await request(c, 0, 1)).data, { error: 'request_id_reused' });
    await lab.shutdown();
    return {
      stale,
      receipts,
      refundSeq: (refund.data as { seq: number }).seq,
      mismatchId: mismatch.id,
      owner,
      incident: first.data as Incident,
      release: { target, ref: x.ref, approval: proof.approval },
    };
  } catch (e) {
    stale.dispose();
    throw e;
  }
}

async function recover(c: Config, prior: Awaited<ReturnType<typeof interrupt>>) {
  const a = client(c, held, 'original', 25);
  const payment = client(c, merchant, 'receipt', 3775);
  assert.deepEqual((await payment.sensitive('refund-once')).data, {
    seq: prior.refundSeq,
    replayed: true,
  });
  assert.deepEqual((await payment.record(3776)).data, { error: 'immutable_receipt' });
  const report = client(c, bank, 'quarterly', 0);
  const mismatch = await report.find((t) => t.state === 'conflict');
  assert.equal(mismatch.id, prior.mismatchId);
  assert.equal(mismatch.reason, 'evidence_mismatch');
  assert.equal(mismatch.expected, 0);
  assert.equal(mismatch.actual, 1);
  assert.deepEqual((await report.sensitive()).data, { error: 'scoped_hold' });
  assert.equal((await report.core('statement-ok', 'new-statement')).status, 200);
  const same = await request(c, 0);
  assert.equal(same.status, 200);
  assert.deepEqual(same.data, { seq: prior.receipts[0], replayed: true });
  const changed = await request(c, 0, 1);
  assert.equal(changed.status, 409);
  assert.deepEqual(changed.data, { error: 'request_id_reused' });
  const denied = await call(c, 'gateway', 'client', '/v1/operations', {
    scope: quota,
    ref: 'sale-0',
    requestId: 'another',
    action: 'export_members',
    quantity: 1,
  });
  assert.equal(denied.status, 423);
  assert.deepEqual(denied.data, { error: 'cumulative_limit' });
  assert.deepEqual((await a.sensitive()).data, { error: 'manual_takeover' });
  assert.equal((await a.core('new-core', 'new-core')).status, 200);
  const release = () => call(c, 'gateway', 'release', '/v1/releases', prior.release);
  assert.deepEqual((await release()).data, { error: 'manual_takeover' });
  const guardian = channel(c, held);
  const draft = await guardian.prepare('original');
  assert.equal(draft.activeHolds, 1);
  const back = await guardian.send('resume', await guardian.approved(draft));
  assert.equal(back.status, 200);
  assert.deepEqual(back.data, { manual: false, generation: 2, session: null, replayed: false });
  assert.deepEqual((await release()).data, { error: 'stale_generation' });
  assert.deepEqual((await a.sensitive()).data, { error: 'scoped_hold' });
  const { id, version } = prior.incident;
  const delayedVote = await call(c, 'control', 'owner', `/v1/incidents/${id}/approvals`, {
    version,
    proof: prior.owner,
  });
  assert.equal(delayedVote.status, 200);
  const conflict = await a.find((t) => t.state === 'conflict');
  assert.equal(conflict.reason, 'trial_failed');
  assert.equal(conflict.trialFailure, 'gateway_rejected');
  assert.deepEqual((await a.sensitive()).data, { error: 'scoped_hold' });
  const recheck = await call(c, 'control', 'security', `/v1/incidents/${id}/rechecks`, {
    version: conflict.version,
  });
  assert.equal(recheck.status, 200);
  const fresh = await a.find((t) => t.state === 'review');
  assert.equal(fresh.review?.generation, 2);
  assert.deepEqual(fresh.approvals, []);
  await approveBoth(c, fresh);
  await a.find((t) => t.state === 'closed');
  assert.equal((await a.sensitive('reviewed')).status, 200);
  const b = client(c, delayed, 'in-flight', 12);
  const incident = await b.find((t) => t.state === 'review');
  assert.equal(incident.signalCount, 1);
  assert.deepEqual((await b.sensitive()).data, { error: 'scoped_hold' });
  await waitForPending(c, 0);
}

async function drill() {
  const original = fixture();
  const cleanup: ReturnType<typeof scratch>[] = [];
  try {
    const prior = await interrupt(original);
    cleanup.push(prior.stale);
    const expected = checkpoint(original.c.dir);
    assert.equal(expected.summary.journal.pending, 1);
    const archive = copyCheckpoint(original.c.dir, expected, 'capture');
    cleanup.push(archive);
    controls(prior.stale.dir, archive.dir, expected);
    const begin = performance.now();
    const copy = copyCheckpoint(archive.dir, expected, 'restore');
    cleanup.push(copy);
    const c = localConfig(copy.dir, true);
    const lab = cluster(c);
    try {
      await lab.startAll();
      await recover(c, prior);
    } finally {
      await lab.shutdown();
    }
    const elapsedMs = Math.ceil(performance.now() - begin);
    const after = inspectState(c.dir);
    assert.ok(after.journal.last === expected.summary.journal.last + 3);
    assert.equal(after.journal.pending, 0);
    const scopes = [held, quota, delayed, merchant, bank].map((name) => {
      const before = expected.summary.scopes.find((s) => s.scope === name);
      const result = after.scopes.find((s) => s.scope === name);
      assert.ok(before && result);
      return { before, after: result };
    });
    assert.equal(scopes[0].before.manual, true);
    assert.equal(scopes[0].after.generation, 2);
    assert.equal(scopes[0].after.activeHolds, 0);
    assert.equal(scopes[0].after.jobs, 4);
    assert.equal(scopes[1].after.volume, ceiling.total);
    assert.deepEqual(scopes[1].before, scopes[1].after);
    assert.equal(scopes[2].after.activeHolds, 1);
    assert.deepEqual(scopes[3].before, scopes[3].after);
    assert.equal(scopes[3].after.volume, 3775);
    assert.equal(scopes[3].after.jobs, 1);
    assert.deepEqual(scopes[4].before, scopes[4].after);
    assert.equal(scopes[4].after.activeHolds, 1);
    assert.equal(after.receipts, expected.summary.receipts);
    assert.ok(
      isUnchanged(original.c.dir, expected) && isUnchanged(archive.dir, expected),
      'Original state changed',
    );
    return {
      schema: 1,
      synthetic: true,
      passed: true,
      elapsedMs,
      files: expected.files.length,
      walFiles: expected.files.filter((f) => f.name.endsWith('-wal')).length,
      refused: ['stale', 'missing-wal', 'mixed-wal', 'corrupt-database'],
      replay: 'original-sequence',
      refundEffects: scopes[3].after.jobs,
      bankMismatch: 'held-with-statement-available',
      changedRequest: 409,
      overTotal: 423,
      staleRelease: 'stale_generation',
      staleVote: 'recorded-but-trial-rejected',
      freshReview: 'closed',
      pending: [expected.summary.journal.pending, after.journal.pending],
      preservedSources: true,
      committedAfterRestore: after.journal.last - expected.summary.journal.last,
      scopes,
    };
  } finally {
    await original.dispose();
    for (const item of cleanup.reverse()) item.dispose();
  }
}

function isUnchanged(dir: string, expected: Snapshot) {
  const after = checkpoint(dir);
  return (
    expected.files.length === after.files.length &&
    expected.files.every((f, i) => f.name === after.files[i].name && f.digest === after.files[i].digest)
  );
}
console.log(JSON.stringify(await drill(), null, 2));
