import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import type { Config, Scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { pendingLimit, pendingMs } from '../src/intake.ts';
import { shop } from '../src/services/shop.ts';
import { client } from '../tools/client.ts';
import { fixture } from './stack.ts';

const front = randomBytes(32).toString('hex');
const order = (requestId: string, units = 100) => ({ requestId, ref: requestId, units });
function outlet(c: Config, scope: Scope = 'store-A17') {
  const app = shop(c, front, scope);
  const send = (path: string, payload?: object, token = front) =>
    app.inject({
      method: payload ? 'POST' : 'GET',
      url: `/v1/intake${path}`,
      headers: { host: '127.0.0.1:8413', authorization: `Bearer ${token}` },
      payload,
    });
  const add = (requestId: string, units = 100) => send('', order(requestId, units));
  async function wait(id: string, state: string) {
    const until = Date.now() + 12000;
    do {
      const r = await send(`/${id}`);
      if (r.statusCode === 200 && r.json().state === state) return r.json();
      await pause(40);
    } while (Date.now() < until);
    throw Error(`Missing intake state ${state}`);
  }
  return { add, send, wait, close: () => app.close() };
}
test('a disconnected depot accepts bounded positive stock receipts only', async (t) => {
  const { c, dispose } = fixture();
  const local = outlet(c, 'depot-L01');
  t.after(async () => {
    await local.close();
    await dispose();
  });
  assert.equal((await local.add('empty', 0)).statusCode, 422);
  assert.equal((await local.add('large', 101)).statusCode, 422);
  assert.equal(
    (await local.send('', { ...order('outbound', 1), action: 'dispatch_parcels' })).statusCode,
    400,
  );
  for (let i = 0; i < 10; i++) assert.equal((await local.add(`lot-${i}`, 100)).statusCode, 202);
  assert.equal((await local.add('full', 1)).statusCode, 429);
});
test('outlet accepts provisional core work during gateway loss, then settles exactly once after both restarts', async (t) => {
  const { lab, c, dispose } = fixture();
  await lab.start('gateway');
  const saved = await client(c, 'store-A17', 'ambiguous', 100).core('ambiguous');
  await lab.stop('gateway');
  let a = outlet(c);
  t.after(async () => {
    await a.close();
    await dispose();
  });
  assert.equal((await a.send('', order('denied'), 'other')).statusCode, 403);
  for (const bad of [{ scope: 'store-B03' }, { action: 'export_members' }, { rows: 1 }])
    assert.equal((await a.send('', { ...order('bad'), ...bad })).statusCode, 400);
  assert.equal((await a.add('zero', 0)).statusCode, 422);
  assert.equal((await a.add('large', 100001)).statusCode, 422);
  assert.equal((await a.add('ambiguous')).statusCode, 202);
  const results = await Promise.all(Array.from({ length: 12 }, () => a.add('sale')));
  assert.ok(
    results.every((r) => r.statusCode === 202 && r.json().state === 'pending' && r.json().seq === null),
  );
  assert.equal((await a.add('sale', 101)).statusCode, 409);
  assert.equal((await a.send('', { ...order('other'), ref: 'sale' })).statusCode, 409);
  await a.close();
  const db = new DatabaseSync(join(c.dir, 'shop.sqlite'), { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get()?.n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intake').get()?.n, 2);
  db.close();
  assert.throws(() => shop(c, front, 'merchant-M21'), /Outlet scope changed/);
  a = outlet(c);
  assert.equal((await a.send('/sale')).json().state, 'pending');
  await lab.start('gateway');
  const normal = await a.wait('sale', 'committed');
  const ambiguous = await a.wait('ambiguous', 'committed');
  assert.equal(ambiguous.seq, (saved.data as { seq: number }).seq);
  assert.equal((await a.add('sale')).json().seq, normal.seq);
  await lab.stop('gateway');
  const log = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
  assert.equal(log.prepare('SELECT count(*) AS n FROM operations').get()?.n, 2);
  log.close();
});

test('denied and expired intents stop delivery and a read-only confirmation never creates an operation', async (t) => {
  const { lab, c, dispose } = fixture();
  await lab.start('gateway');
  await client(c, 'store-A17', 'known', 100).core('known');
  let a = outlet({ ...c, tokens: { client: randomBytes(32).toString('hex') } });
  t.after(async () => {
    await a.close();
    await dispose();
  });
  for (const key of ['known', 'missing']) {
    assert.equal((await a.add(key)).statusCode, 202);
    assert.equal((await a.wait(key, 'review')).reason, 'gateway_denial');
    assert.equal((await a.add(key)).statusCode, 409);
  }
  await a.close();
  a = outlet({ ...c, interval: 60000 });
  await a.add('expired');
  await a.close();
  const db = new DatabaseSync(join(c.dir, 'shop.sqlite'));
  db.prepare("UPDATE intake SET received=? WHERE requestId='expired'").run(Date.now() - pendingMs - 1);
  db.close();
  a = outlet(c);
  assert.equal((await a.wait('expired', 'review')).reason, 'expired');
  assert.equal((await a.send('/known/confirm', {})).json().state, 'committed');
  for (const ref of ['missing', 'expired'])
    assert.equal((await a.send(`/${ref}/confirm`, {})).statusCode, 409);
  const journal = await call(c, 'gateway', 'journal', '/v1/journal?after=0');
  assert.equal((journal.data as unknown[]).length, 1);
  const body = { scope: 'store-A17', action: 'checkout', ...order('known', 101) };
  assert.equal((await call(c, 'gateway', 'client', '/v1/confirmations', body)).status, 409);
  assert.equal(
    (
      await call(c, 'gateway', 'client', '/v1/confirmations', {
        ...body,
        units: undefined,
        action: 'export_members',
      })
    ).status,
    400,
  );
});

test('intake count and native unit bounds remain independent and durable', async (t) => {
  for (const [n, units] of [
    [10, 100000],
    [pendingLimit, 1],
  ]) {
    const { c, dispose } = fixture();
    const a = outlet({ ...c, interval: 60000 });
    t.after(async () => {
      await a.close();
      await dispose();
    });
    for (let i = 0; i < n; i++) assert.equal((await a.add(`admit-${i}`, units)).statusCode, 202);
    assert.equal((await a.add('overflow', 1)).statusCode, 429);
    assert.equal((await a.add('admit-0', units)).statusCode, 202);
  }
});
