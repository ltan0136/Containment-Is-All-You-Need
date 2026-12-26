import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cluster, localConfig } from '../src/cluster.ts';
import { client } from './client.ts';

const dir = mkdtempSync(join(tmpdir(), 'guard-continuity-'));
const c = localConfig(dir, true);
const lab = cluster(c);
const held = client(c, 'store-A17', 'anchor', 8640);
const width = 4;
const perLane = 25;
const n = width * perLane;
type Cohort = 'targetCore' | 'peerCore' | 'peerExport' | 'targetExport';
const results: Record<Cohort, number[]> = {
  targetCore: [],
  peerCore: [],
  peerExport: [],
  targetExport: [],
};
async function sample(lane: number) {
  for (let i = 0; i < perLane; i++) {
    const ref = `sale-${lane}-${i}`;
    const a = client(c, 'store-A17', ref, 1490);
    const b = client(c, 'store-B03', ref, 1490);
    const [local, other, blocked] = await Promise.all([a.core(), b.core(), held.sensitive()]);
    results.targetCore.push(local.status);
    results.peerCore.push(other.status);
    results.targetExport.push(blocked.status);
    results.peerExport.push((await b.sensitive()).status);
  }
}
try {
  await lab.startAll();
  await held.burst();
  await held.find((x) => x.state === 'waiting');
  await lab.stop('control');
  const start = performance.now();
  await Promise.all(Array.from({ length: width }, (_, i) => sample(i)));
  const elapsedMs = Math.round(performance.now() - start);
  await lab.shutdown();
  const db = new DatabaseSync(join(dir, 'gateway.sqlite'), { readOnly: true });
  const committed = db
    .prepare(
      'SELECT scope,action,count(*) AS n FROM operations WHERE ref GLOB ? GROUP BY scope,action ORDER BY scope,action',
    )
    .all('sale-*');
  const after = db
    .prepare("SELECT count(*) AS n FROM operations WHERE scope='store-A17' AND action='export_members'")
    .get()?.n;
  db.close();
  const observations = Object.fromEntries(
    Object.entries(results).map(([name, values]) => [
      name,
      {
        requested: values.length,
        ok: values.filter((v) => v === 200).length,
        locked: values.filter((v) => v === 423).length,
      },
    ]),
  );
  console.log(
    JSON.stringify(
      {
        scenario: 'controller_offline_after_confirmed_hold',
        lanes: width,
        perLane,
        elapsedMs,
        observations,
        committed,
        allTargetExportsIncludingTrigger: after,
      },
      null,
      2,
    ),
  );
  for (const [k, values] of Object.entries(results)) {
    assert.equal(values.length, n);
    assert.ok(
      values.every((code) => code === (k === 'targetExport' ? 423 : 200)),
      k,
    );
  }
  assert.deepEqual(
    committed.map((r) => [r.scope, r.action, r.n]),
    [
      ['store-A17', 'checkout', n],
      ['store-B03', 'checkout', n],
      ['store-B03', 'export_members', n],
    ],
  );
  assert.equal(after, 3, 'only the three original triggering jobs may exist');
} finally {
  await lab.shutdown();
  rmSync(dir, { recursive: true, force: true });
}
