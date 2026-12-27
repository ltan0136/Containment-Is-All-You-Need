import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import type { Cluster } from '../src/cluster.ts';
import { comparisonScopes, type Scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { objective } from '../src/objectives.ts';
import { shop } from '../src/services/shop.ts';

export function deferredItems(name: Scope) {
  return Array.from({ length: objective(name).minDeferred }, (_, j) => ({
    requestId: `queued-${name}-${j}`,
    ref: `deferred-${j}`,
    units: 1,
  }));
}

export type IntakeTiming = {
  scope: Scope;
  requestId: string;
  ref: string;
  units: number;
  offered: number;
  confirmed?: number;
  seq?: number;
};
export type PartitionStudy = {
  delayMs: number;
  requests: Map<string, IntakeTiming>;
  stopped?: number;
  ready?: number;
};

export async function partition(
  lab: Cluster,
  names: readonly Scope[] = comparisonScopes,
  study?: PartitionStudy,
) {
  const c = lab.config;
  const outlets = new Map<Scope, ReturnType<typeof shop>>();
  const sites = names.map((name, i) => ({
    name,
    principal: `outlet-${i}`,
    dir: join(c.dir, name),
    front: randomBytes(32).toString('hex'),
    token: randomBytes(32).toString('hex'),
    items: deferredItems(name),
  }));
  async function close() {
    await Promise.all([...outlets.values()].map((app) => app.close()));
    outlets.clear();
  }
  async function start() {
    for (const { dir, token, front, name } of sites) {
      const app = shop({ ...c, dir, tokens: { client: token } }, front, name);
      outlets.set(name, app);
      await app.listen({ host: '127.0.0.1', port: 0 });
    }
  }
  async function send(s: (typeof sites)[number], item: (typeof s.items)[number], write: boolean) {
    const addr = outlets.get(s.name)?.server.address();
    assert.ok(addr && typeof addr === 'object');
    const url = `http://127.0.0.1:${addr.port}/v1/intake`;
    const result = await fetch(write ? url : `${url}/${item.requestId}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
      headers: {
        authorization: `Bearer ${s.front}`,
        ...(write ? { 'content-type': 'application/json' } : {}),
      },
      method: write ? 'POST' : 'GET',
      body: write ? JSON.stringify(item) : undefined,
    });
    assert.equal(result.status, write ? 202 : 200);
    const data = await result.json();
    assert.equal(data.requestId, item.requestId);
    return data;
  }
  for (const s of sites) {
    mkdirSync(s.dir);
    const r = await call(c, 'gateway', 'registrar', '/v1/clients', {
      scope: s.name,
      principal: s.principal,
      digest: fingerprint(s.token),
      expires: Date.now() + 600000,
    });
    assert.equal(r.status, 200);
  }
  if (study) study.stopped = performance.now();
  await lab.stop('gateway');
  try {
    await start();
    for (const s of sites) {
      for (const item of s.items) {
        study?.requests.set(item.requestId, { scope: s.name, ...item, offered: performance.now() });
        const data = await send(s, item, true);
        assert.equal(data.state, 'pending');
        assert.equal(data.seq, null);
      }
    }
    await close();
    await start();
    for (const s of sites)
      for (const item of s.items) assert.equal((await send(s, item, false)).state, 'pending');
    const check = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
    try {
      assert.equal(
        check.prepare("SELECT count(*) AS n FROM operations WHERE requestId GLOB 'queued-*'").get()?.n,
        0,
      );
    } finally {
      check.close();
    }
    if (study?.delayMs) await pause(study.delayMs);
    await lab.start('gateway');
    const restored = performance.now();
    if (study) study.ready = restored;
    const results = await Promise.all(
      sites.map(async (s) => {
        for (const item of s.items) {
          for (;;) {
            const r = await send(s, item, false);
            if (r.state === 'committed') {
              const receipt = await call(
                { ...c, tokens: { client: s.token } },
                'gateway',
                'client',
                '/v1/confirmations',
                { ...item, scope: s.name, action: objective(s.name).core },
              );
              assert.equal(receipt.status, 200);
              assert.deepEqual(receipt.data, { seq: r.seq, replayed: true });
              if (study) {
                const timing = study.requests.get(item.requestId);
                assert.ok(timing);
                timing.confirmed = performance.now();
                timing.seq = r.seq;
              }
              break;
            }
            assert.equal(r.state, 'pending');
            assert.ok(
              performance.now() - restored < objective(s.name).maxSettlementMs,
              'missed settlement objective',
            );
            await pause(75);
          }
        }
        return [
          s.name,
          { deferred: s.items.length, settlementMs: Math.ceil(performance.now() - restored) },
        ] as const;
      }),
    );
    return new Map(results);
  } finally {
    await close();
  }
}
