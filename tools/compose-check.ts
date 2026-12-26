import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import type { Config } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { client } from './client.ts';

import { logSample } from './log-fixture.ts';

const c: Config = JSON.parse(readFileSync('/operator/config.json', 'utf8'));
assert.deepEqual(Object.keys(c.tokens).sort(), ['accounting', 'client', 'observer', 'registrar']);
for (const role of ['security', 'owner'])
  assert.equal(existsSync(`/operator/review-${role}.pem`), false);
const { front, outbound } = JSON.parse(readFileSync('/operator/shop.json', 'utf8'));
const order = client(c, 'store-A17', 'A17-sale', 1900);
async function post(kind: 'sales' | 'exports', key: string) {
  const r = await fetch(`http://shop:8413/v1/${kind}`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    headers: { authorization: `Bearer ${front}`, 'content-type': 'application/json' },
    body: JSON.stringify(
      kind === 'sales'
        ? { ref: key, requestId: key, cents: 1900 }
        : { ref: 'A17-sale', requestId: key, rows: 5 },
    ),
  });
  return { status: r.status, data: await r.json() };
}
async function pending(submit = false) {
  const r = await fetch(`http://shop:8413/v1/intake${submit ? '' : '/outage-order'}`, {
    method: submit ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    headers: {
      authorization: `Bearer ${front}`,
      ...(submit ? { 'content-type': 'application/json' } : {}),
    },
    body: submit
      ? JSON.stringify({ ref: 'outage-order', requestId: 'outage-order', units: 2200 })
      : undefined,
  });
  return { status: r.status, data: await r.json() };
}
switch (process.argv[2]) {
  case 'intake': {
    assert.equal((await post('exports', 'no-provisional-export')).status, 503);
    const result = await pending(true);
    assert.equal(result.status, 202);
    assert.equal(result.data.state, 'pending');
    assert.equal(result.data.seq, null);
    assert.equal((await pending(true)).status, 202);
    break;
  }
  case 'settle': {
    let result = await pending();
    for (let i = 0; i < 60 && result.data.state === 'pending'; i++) {
      await pause(500);
      result = await pending();
    }
    assert.equal(result.status, 200);
    assert.equal(result.data.state, 'committed');
    assert.equal((await pending(true)).data.seq, result.data.seq);
    const proof = await call(c, 'gateway', 'client', '/v1/confirmations', {
      scope: 'store-A17',
      action: 'checkout',
      requestId: 'outage-order',
      ref: 'outage-order',
      units: 2200,
    });
    assert.equal(proof.status, 200);
    assert.deepEqual(proof.data, { seq: result.data.seq, replayed: true });
    assert.equal((await post('exports', 'still-held')).status, 423);
    break;
  }
  case 'otlp': {
    const a = client(c, 'store-A17', 'telemetry', 1700);
    assert.equal((await a.core()).status, 200);
    const r = await fetch('http://collector:4318/v1/logs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(logSample('telemetry', 'exercise')),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(r.status, 200);
    await a.find((i) => i.state === 'waiting', 30000);
    assert.equal((await a.sensitive()).status, 423);
    break;
  }
  case 'correlated': {
    const a = client(c, 'store-A17', 'telemetry', 1700);
    const x = await a.find((i) => i.signalCount === 2);
    const r = await call(c, 'control', 'observer', `/v1/incidents/${x.id}`);
    assert.deepEqual(
      (r.data as { signals: { source: string }[] }).signals.map((s) => s.source).sort(),
      ['otel', 'wazuh'],
    );
    assert.equal((await a.sensitive()).status, 423);
    assert.equal((await a.core('sale2', 'second')).status, 200);
    break;
  }
  case 'prepare': {
    const r = await call(c, 'gateway', 'registrar', '/v1/clients', {
      principal: 'outlet-a17',
      digest: fingerprint(outbound),
      scope: 'store-A17',
      expires: Date.now() + 3600000,
    });
    assert.equal(r.status, 200);
    assert.equal((await post('sales', 'A17-sale')).status, 200);
    assert.equal((await post('sales', 'A17-sale')).data.replayed, true);
    for (let i = 0; i < 3; i++) assert.equal((await post('exports', `export-${i}`)).status, 200);
    await order.find((i) => i.state === 'waiting', 30000);
    assert.equal((await post('exports', 'locked')).status, 423);
    assert.equal(
      (await client({ ...c, tokens: { client: outbound } }, 'store-B03', 'peer', 10).core()).status,
      403,
    );
    break;
  }
  case 'offline': {
    assert.equal((await post('sales', 'A17-offline')).status, 200);
    assert.equal((await post('exports', 'blocked-offline')).status, 423);
    assert.equal((await post('exports', 'export-1')).data.replayed, true);
    break;
  }
  case 'evidence': {
    assert.equal((await order.record()).status, 200);
    const x = await order.find((i) => i.state === 'review', 30000);
    assert.equal(x.review?.exposure, 15);
    assert.equal(x.review?.jobs, 3);
    assert.deepEqual(x.approvals, []);
    console.log(x.id, x.version);
    break;
  }
  case 'one-vote': {
    const x = await order.find((i) => i.state === 'review');
    assert.deepEqual(x.approvals, ['security']);
    assert.equal(Object.hasOwn(x, 'signatures'), false);
    assert.equal((await post('exports', 'awaiting-owner')).status, 423);
    assert.equal((await post('sales', 'during-review')).status, 200);
    break;
  }
  case 'recover': {
    await order.find((i) => i.state === 'closed', 30000);
    assert.equal((await post('exports', 'after')).status, 200);
    break;
  }
  default:
    throw Error('Unknown exercise phase');
}
if (process.argv[2] !== 'evidence') console.log('Container check passed', process.argv[2]);
