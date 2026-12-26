import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { call } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { shop } from '../src/services/shop.ts';
import { client } from '../tools/client.ts';
import { fixture } from './stack.ts';

test('independent outlet persists only permitted receipts and handles ambiguous gateway loss', async (t) => {
  const { lab, c, dispose } = fixture();
  const front = randomBytes(32).toString('hex');
  const outbound = randomBytes(32).toString('hex');
  await lab.startAll();
  const app = shop({ ...c, tokens: { client: outbound } }, front);
  t.after(async () => {
    await app.close();
    await dispose();
  });
  assert.equal(
    (
      await call(c, 'gateway', 'registrar', '/v1/clients', {
        principal: 'shop-17',
        scope: 'store-A17',
        expires: Date.now() + 60000,
        digest: fingerprint(outbound),
      })
    ).status,
    200,
  );
  const send = (requestId: string, risk = false, token = front) =>
    app.inject({
      method: 'POST',
      url: risk ? '/v1/exports' : '/v1/sales',
      headers: { host: '127.0.0.1:8413', authorization: `Bearer ${token}` },
      payload: risk ? { requestId, ref: 'sale', rows: 10 } : { requestId, ref: requestId, cents: 100 },
    });
  assert.equal((await send('sale', false, outbound)).statusCode, 403);
  assert.equal((await send('sale')).statusCode, 200);
  for (const r of ['a', 'b', 'c']) assert.equal((await send(r, true)).statusCode, 200);
  await client(c, 'store-A17', 'sale', 100).find((i) => i.state === 'waiting');
  await lab.stop('control');
  assert.equal((await send('d', true)).statusCode, 423);
  assert.equal((await send('a', true)).json().replayed, true);
  assert.equal((await send('next')).statusCode, 200);
  await lab.stop('gateway');
  assert.equal((await send('retry')).statusCode, 503);
  await lab.start('gateway');
  assert.equal((await send('retry')).statusCode, 200);
  assert.equal((await send('retry')).json().replayed, true);
});
