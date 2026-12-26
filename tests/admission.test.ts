import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { admission, jobLimits } from '../src/admission.ts';
import { type Config, type Scope, scopes } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { client } from '../tools/client.ts';
import { fixture } from './stack.ts';

function job(
  c: Config,
  scope: Scope,
  ref: string,
  quantity?: number,
  requestId: string = randomUUID(),
) {
  return call(c, 'gateway', 'client', '/v1/operations', {
    scope,
    ref,
    action: scopes[scope].risk,
    quantity,
    requestId,
  });
}

test('gateway alone enforces volume across references, concurrent requests, replay and restart', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.start('gateway');
  const a = client(c, 'store-A17', 'first', 1);
  await a.core();
  await a.core('two', 'second');
  assert.equal((await job(c, 'store-A17', 'first', 51)).status, 423);
  assert.equal((await job(c, 'store-A17', 'first', 0)).status, 400);
  const first = await job(c, 'store-A17', 'first', 50, 'one');
  assert.equal(first.status, 200);
  const results = await Promise.all(
    Array.from({ length: 32 }, (_, i) => job(c, 'store-A17', i % 2 ? 'first' : 'second', 50)),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 3);
  assert.equal(results.filter((r) => r.status === 423).length, 29);
  await lab.stop('gateway');
  await lab.start('gateway');
  assert.equal((await job(c, 'store-A17', 'first', 50, 'one')).status, 200);
  assert.equal((await job(c, 'store-A17', 'first', 49, 'one')).status, 409);
  assert.equal((await a.sensitive()).status, 423);
  assert.equal((await a.core('continue', 'third')).status, 200);
  const peer = client(c, 'store-B03', 'peer', 2);
  await peer.core();
  assert.equal((await peer.sensitive()).status, 200);
  const path = '/v1/budgets/store-A17';
  assert.equal((await call(c, 'gateway', 'client', path)).status, 403);
  const budget = await call(c, 'gateway', 'executor', path);
  assert.deepEqual((budget.data as { usage: unknown }).usage, {
    jobs: 4,
    volume: 200,
    recentJobs: 4,
    recentVolume: 200,
  });
});

test('anchored amounts and recipients cannot be discounted by the caller, bank copies are explicit', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.start('gateway');
  for (const [scope, units, n] of [
    ['merchant-M21', 50000, 2],
    ['account-U08', 100, 5],
    ['desk-F06', 5, 2],
  ] as const) {
    const a = client(c, scope, 'ref', units);
    await a.core();
    const bank = scope === 'desk-F06';
    if (!bank) assert.equal((await job(c, scope, 'ref', 1)).status, 400);
    for (let i = 0; i < n; i++)
      assert.equal((await job(c, scope, 'ref', bank ? 5 : undefined)).status, 200);
    assert.equal((await a.sensitive()).status, 423);
    assert.equal((await a.core('new', 'normal')).status, 200);
  }
});

test('v1 migration counts old jobs and the cumulative bound survives rolling expiry', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  const path = join(c.dir, 'gateway.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE operations(seq INTEGER PRIMARY KEY,scope TEXT,ref TEXT,action TEXT,requestId TEXT,units INTEGER,at INTEGER);
 CREATE TABLE holds(id TEXT PRIMARY KEY,scope TEXT,action TEXT,released INTEGER DEFAULT 0);
 INSERT INTO operations VALUES (1,'merchant-M21','old','collect','1',50000,1);
 INSERT INTO operations VALUES (2,'merchant-M21','old','batch_refund','2',NULL,2);
 INSERT INTO operations VALUES (3,'merchant-M21','old','batch_refund','3',NULL,3);
 PRAGMA user_version=1;`);
  old.close();
  await lab.start('gateway');
  const a = client(c, 'merchant-M21', 'old', 50000);
  assert.equal((await a.sensitive()).status, 200);
  assert.equal((await a.sensitive()).status, 200);
  assert.deepEqual((await a.sensitive()).data, { error: 'cumulative_limit' });
  await lab.stop('gateway');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const budget = admission(db);
    const at = Number(db.prepare('SELECT max(at) AS n FROM operations').get()?.n);
    assert.ok(Number(budget.read('merchant-M21', at + jobLimits.windowMs - 1).usage.recentJobs) > 0);
    assert.equal(budget.read('merchant-M21', at + jobLimits.windowMs).usage.recentJobs, 0);
    assert.throws(() => budget.check('merchant-M21', 1, at + jobLimits.windowMs), /cumulative_limit/);
  } finally {
    db.close();
  }
});

test('a hold writer cannot sign a trial and release authority alone cannot skip a trial', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.start('gateway');
  const a = client(c, 'store-A17', 'sale', 10);
  await a.core();
  const target = { id: randomUUID(), scope: 'store-A17', action: 'export_members' };
  const body = { target, ref: 'sale' };
  assert.equal(
    (await call(c, 'gateway', 'executor', '/v1/holds', { ...target, ref: 'sale' })).status,
    200,
  );
  assert.equal((await call(c, 'gateway', 'release', '/v1/holds', target)).status, 403);
  assert.equal((await call(c, 'gateway', 'release', '/v1/releases', body)).status, 409);
  assert.equal((await call(c, 'gateway', 'release', '/v1/trials', body)).status, 403);
  assert.equal((await call(c, 'gateway', 'executor', '/v1/trials', body)).status, 409);
  assert.equal((await call(c, 'gateway', 'executor', '/v1/releases', body)).status, 403);
  assert.equal(
    (await call(c, 'gateway', 'release', '/v1/releases', { ...body, ref: 'different' })).status,
    409,
  );
  assert.equal((await a.sensitive()).status, 423);
});
