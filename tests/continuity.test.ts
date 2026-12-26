import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { jobLimits } from '../src/admission.ts';
import {
  gatewayReader,
  gatewayStatus,
  outletReader,
  outletStatus,
  queueIndex,
} from '../src/continuity.ts';
import { type Config, type Scope, scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { pendingLimit } from '../src/intake.ts';
import { shop } from '../src/services/shop.ts';
import { client } from '../tools/client.ts';
import { channel } from '../tools/lab-authority.ts';
import { formatStatus, fresh, status } from '../tools/status.ts';
import { fixture } from './stack.ts';

const name = 'store-A17';
const peer = 'store-B03';
const secret = () => randomBytes(32).toString('hex');
const site = (c: Config) => ({ ports: c.ports, gatewayKey: c.tokens.continuity });
const row = (report: Awaited<ReturnType<typeof status>>, target: Scope = name) => {
  const entry = report.rows.find((x) => x.scope === target);
  assert.ok(entry);
  return entry;
};

test('loss before and after enforcement gives different evidence, including delayed application on reconnect', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = client(c, name, 'private-first', 24);
  const b = client(c, peer, 'private-later', 77);
  await a.record();
  await a.burst();
  await a.find((x) => x.state === 'review');
  await lab.stop('control');
  assert.equal((await a.sensitive()).status, 423);
  for (let i = 0; i < 2; i++)
    assert.equal((await a.core('private-retry', 'private-checkout')).status, 200);
  await b.record();
  await b.burst();
  const report = await status(site(c));
  assert.equal(report.gateway.state, 'sampled');
  assert.equal(report.outlet.state, 'not_configured');
  assert.deepEqual(report.health, {
    control: 'unknown',
    ledger: 'responded',
    detector: 'not_observed',
  });
  assert.equal(row(report).recentCore, 2);
  assert.equal(row(report).activity, 'recent_commits');
  assert.equal(row(report).restriction?.activeHolds, 1);
  assert.equal(row(report, peer).restriction?.activeHolds, 0);
  assert.equal(row(report, peer).restriction?.usage.volume, 3);
  assert.equal(row(report, 'merchant-M21').activity, 'no_commits');
  assert.doesNotMatch(
    JSON.stringify(report) + formatStatus(report),
    /private-|requestId|principal|session|[a-f0-9]{64}/,
  );
  const { send, freeze } = channel(c, 'merchant-M21');
  assert.equal((await send('freeze', freeze())).status, 200);
  const next = await status(site(c));
  assert.equal(row(next, 'merchant-M21').restriction?.manual, true);
  assert.match(formatStatus(next, true), /人工接管/);
  await lab.start('control');
  await b.find((x) => x.state === 'review');
  assert.equal((await b.sensitive()).status, 423);
  const recovered = await status(site(c));
  assert.equal(row(recovered, peer).restriction?.activeHolds, 1);
  assert.equal(row(recovered).restriction?.activeHolds, 1);
  assert.equal(recovered.health.control, 'responded');
});

test('outlet evidence survives loss of gateway and restart, then distinguishes unresolved work from commits', async (t) => {
  const { c, lab, dispose } = fixture();
  const key = secret(),
    front = secret();
  const start = async () => {
    const app = shop({ ...c, tokens: { client: c.tokens.client } }, front, name, key);
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const outlet = { scope: name as Scope, key, port: Number(new URL(address).port) };
    return { app, outlet };
  };
  await lab.start('gateway');
  const a = client(c, name, 'existing-reference', 9);
  assert.equal((await a.core('original-commit')).status, 200);
  await lab.stop('gateway');
  let service = await start();
  t.after(async () => {
    await service.app.close();
    await dispose();
  });
  const take = (requestId: string, ref: string) =>
    service.app.inject({
      method: 'POST',
      url: '/v1/intake',
      headers: { host: '127.0.0.1:8413', authorization: `Bearer ${front}` },
      payload: { requestId, ref, units: 8 },
    });
  const get = () => status({ ...site(c), outlet: service.outlet });
  assert.equal((await take('second', 'existing-reference')).statusCode, 202);
  for (let i = 0; i < 2; i++) assert.equal((await take('third', 'new-reference')).statusCode, 202);
  const outage = await get();
  assert.equal(outage.gateway.state, 'unknown');
  assert.ok(
    outage.rows.every(
      (x) =>
        x.restriction === null &&
        x.activity === 'unknown' &&
        x.recentCore === null &&
        x.lastCoreAt === null,
    ),
  );
  assert.equal(outage.outlet.state, 'sampled');
  const pending = outage.outlet.data.pending;
  assert.equal(pending.count, 2);
  assert.ok(pending.oldestAt);
  assert.match(formatStatus(outage, true), /暂存 2/);
  assert.doesNotMatch(JSON.stringify(outage), /existing-reference|new-reference|second|third/);
  await service.app.close();
  service = await start();
  const restarted = await get();
  assert.equal(restarted.outlet.state, 'sampled');
  assert.deepEqual(restarted.outlet.data.pending, pending);
  await lab.start('gateway');
  let after = await get();
  const until = Date.now() + 10000;
  while (after.outlet.state === 'sampled' && after.outlet.data.pending.count && Date.now() < until) {
    await wait(80);
    after = await get();
  }
  assert.equal(after.outlet.state, 'sampled');
  assert.deepEqual(after.outlet.data.pending, { count: 0, oldestAt: null, more: false });
  assert.equal(after.outlet.data.review.count, 1);
  assert.equal(after.outlet.data.review.oldestAt, pending.oldestAt);
  assert.equal(row(after).recentCore, 2);
  assert.equal((await take('third', 'new-reference')).statusCode, 200);
  assert.equal(row(await get()).recentCore, 2);
  const wrong = await status({ ...site(c), outlet: { ...service.outlet, scope: peer } });
  assert.equal(wrong.gateway.state, 'sampled');
  assert.equal(wrong.outlet.state, 'unknown');
  assert.equal(wrong.outlet.reason, 'invalid');
});

test('reader credentials grant no business, approval, raw journal or cross-source privileges', async (t) => {
  const { c, lab, dispose } = fixture();
  await lab.startAll();
  const key = secret(),
    front = secret();
  assert.throws(() => shop(c, front, name, front), /Invalid outlet reader/);
  const app = shop({ ...c, tokens: { client: c.tokens.client } }, front, name, key);
  t.after(async () => {
    await app.close();
    await dispose();
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const outlet = { scope: name as Scope, key, port: Number(new URL(address).port) };
  const url = '/v1/continuity';
  for (const role of [
    'client',
    'observer',
    'executor',
    'analyst',
    'inspector',
    'guardian',
    'journal',
    'release',
  ] as const) {
    assert.equal((await call(c, 'gateway', role, url)).status, 403);
  }
  for (const path of [
    '/v1/operations',
    '/v1/holds',
    '/v1/releases',
    '/v1/proposals',
    '/v1/trials',
    '/v1/safety/resume',
    '/v1/safety/freeze',
    '/v1/clients',
  ]) {
    assert.equal((await call(c, 'gateway', 'continuity', path, {})).status, 403, path);
  }
  for (const path of ['/v1/journal', '/v1/records/store-A17/private', '/v1/observations/store-A17']) {
    assert.equal((await call(c, 'gateway', 'continuity', path)).status, 403, path);
  }
  assert.equal((await call(c, 'control', 'continuity', '/v1/incidents')).status, 403);
  assert.equal((await call(c, 'ledger', 'continuity', '/v1/receipts', {})).status, 403);
  assert.equal(
    (await app.inject({ url, headers: { host: '127.0.0.1:8413', authorization: `Bearer ${front}` } }))
      .statusCode,
    403,
  );
  for (const path of ['/v1/intake', '/v1/intake/private/confirm', '/v1/sales', '/v1/exports']) {
    const result = await app.inject({
      method: 'POST',
      url: path,
      headers: { host: '127.0.0.1:8413', authorization: `Bearer ${key}` },
      payload: {},
    });
    assert.equal(result.statusCode, 403);
  }
  const swapped = await status({
    ports: c.ports,
    gatewayKey: key,
    outlet: { ...outlet, key: c.tokens.continuity },
  });
  assert.deepEqual(swapped.gateway, { state: 'unknown', reason: 'rejected' });
  assert.deepEqual(swapped.outlet, { state: 'unknown', scope: name, reason: 'rejected' });
  const missing = await status({ ports: c.ports, outlet });
  assert.deepEqual(missing.gateway, { state: 'unknown', reason: 'missing_key' });
  assert.equal(missing.outlet.state, 'sampled');
  assert.equal((await client(c, name, 'after-read-failure', 12).core()).status, 200);
  const independent = await status({ ...site(c), outlet: { ...outlet, key: undefined } });
  assert.equal(row(independent).recentCore, 1);
  assert.equal(independent.outlet.state, 'unknown');
  assert.equal(independent.outlet.reason, 'missing_key');
});

test('time boundaries, complete scope inventory, minimal shape and capped review age are explicit', (t) => {
  const at = 100000;
  const since = at - jobLimits.windowMs;
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE operations(scope TEXT,action TEXT,at INTEGER);
 CREATE INDEX observation_window ON operations(scope,action,at);
 CREATE TABLE intake(state TEXT,received INTEGER);
 ${queueIndex}`);
  const core = db.prepare("INSERT INTO operations VALUES(?,'checkout',?)");
  core.run(name, since);
  core.run(name, since + 1);
  core.run(name, at);
  core.run(peer, since);
  const read = gatewayReader(db, () => ({
    activeHolds: 0,
    manual: false,
    temporaryUntil: null,
    usage: { jobs: 0, volume: 0, recentJobs: 0, recentVolume: 0 },
    reserved: { jobs: 0, volume: 0 },
  }));
  const snap = read(at);
  assert.equal(snap.entries.length, scope.options.length);
  assert.equal(snap.entries.find((x) => x.scope === name)?.recentCore, 2);
  assert.equal(snap.entries.find((x) => x.scope === peer)?.recentCore, 0);
  assert.equal(snap.entries.find((x) => x.scope === peer)?.lastCoreAt, since);
  const entry = snap.entries[0];
  for (const bad of [
    { ...entry, ref: 'unexpected' },
    { ...entry, recentCore: 0 },
    { ...entry, temporaryUntil: at },
    { ...entry, lastCoreAt: at + 1 },
    snap.entries[1],
  ]) {
    assert.equal(
      gatewayStatus.safeParse({ ...snap, entries: [bad, ...snap.entries.slice(1)] }).success,
      false,
    );
  }
  const item = db.prepare('INSERT INTO intake VALUES(?,?)');
  for (let i = 0; i < pendingLimit + 1; i++) item.run('review', at - i);
  item.run('committed', at - 4000);
  item.run('pending', at - 500);
  const outlet = outletReader(db, name)(at);
  assert.deepEqual(outlet.pending, { count: 1, more: false, oldestAt: at - 500 });
  assert.deepEqual(outlet.review, { count: pendingLimit, more: true, oldestAt: at - pendingLimit });
  assert.equal(outletStatus.safeParse({ ...outlet, pending: outlet.review }).success, false);
  assert.equal(
    outletStatus.safeParse({ ...outlet, review: { ...outlet.review, oldestAt: at + 1 } }).success,
    false,
  );
  const sample = { state: 'sampled' as const, data: outlet };
  assert.equal(fresh(sample, at + 25, at + 40).state, 'sampled');
  for (const [start, end] of [
    [at + 26, at + 40],
    [at - 30, at - 26],
    [at + 1, at],
    [at, at + 3000],
  ]) {
    assert.deepEqual(fresh(sample, start, end), { state: 'unknown', reason: 'stale' });
  }
});

test('an unhealthy source cannot redirect a key, supply stale data or override a second source', async (t) => {
  const key = secret();
  let mode = 'stale';
  let redirected = false;
  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      if (req.headers.authorization) redirected = true;
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.url !== '/v1/continuity' || req.headers.authorization !== `Bearer ${key}`) {
      redirected = true;
      res.writeHead(403).end();
      return;
    }
    if (mode === 'redirect') return res.writeHead(307, { location: '/echo' }).end();
    if (mode === 'huge') return res.end('x'.repeat(32769));
    if (mode === 'broken') return res.end('invalid payload');
    const empty = { count: 0, oldestAt: null, more: false };
    res.end(
      JSON.stringify({
        schema: 1,
        source: 'outlet',
        scope: name,
        sampledAt: 1,
        pending: empty,
        review: empty,
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const { port } = address;
  for (const [variant, reason] of [
    ['stale', 'stale'],
    ['redirect', 'unavailable'],
    ['huge', 'invalid'],
    ['broken', 'invalid'],
  ]) {
    mode = variant;
    const report = await status({
      ports: { gateway: port, control: port, ledger: port },
      outlet: { port, key, scope: name },
    });
    assert.deepEqual(report.outlet, { state: 'unknown', scope: name, reason });
    assert.equal(report.health.control, 'responded');
    assert.equal(report.gateway.state, 'unknown');
    assert.doesNotMatch(JSON.stringify(report), /invalid payload|[a-f0-9]{64}/);
  }
  assert.equal(redirected, false);
});
