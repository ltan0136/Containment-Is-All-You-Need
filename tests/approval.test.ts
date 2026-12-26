import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { capabilities } from '../src/cluster.ts';
import type { Config } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { type Reviewer, reviewers } from '../src/review.ts';
import { approveIncident } from '../tools/approval.ts';
import { client } from '../tools/client.ts';
import { detail, fixture } from './stack.ts';

function reviewer(c: Config, role: Reviewer): Config {
  const dir = join(c.dir, role);
  mkdirSync(dir);
  const key = `review-${role}.pem`;
  copyFileSync(join(c.dir, key), join(dir, key));
  return {
    ...c,
    dir,
    tokens: {
      [role]: c.tokens[role],
      receipt_reader: c.tokens.receipt_reader,
      inspector: c.tokens.inspector,
    },
  };
}

test('reviewers separately check gateway and ledger before signing, with no proof in observer snapshots', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = client(c, 'store-A17', 'independent', 120);
  await a.record();
  await a.burst();
  const x = await a.find((i) => i.state === 'review');
  assert.ok(x.review);
  const security = reviewer(c, 'security'),
    owner = reviewer(c, 'owner');
  const match = (change: object) =>
    call(security, 'gateway', 'inspector', '/v1/review-checks', { ...x.review, ...change });
  assert.deepEqual((await match({})).data, { matched: true, id: x.id });
  for (const patch of [
    { units: 121 },
    { generation: 1 },
    { ref: 'mismatch' },
    { jobs: 2 },
    { exposure: 4 },
    { deadline: 1 },
    { purpose: 'resume' },
  ])
    assert.equal((await match(patch)).status, 409);
  assert.equal((await call(c, 'gateway', 'executor', '/v1/review-checks', x.review)).status, 403);
  for (const route of ['trials', 'holds', 'releases', 'operations', 'safety/freeze']) {
    assert.equal((await call(security, 'gateway', 'inspector', `/v1/${route}`, {})).status, 403);
  }
  await assert.rejects(approveIncident(security, 'security', x.id, x.version, 2), /scope total/);
  await assert.rejects(
    approveIncident({ ...security, witnessKey: c.reviewKeys.owner }, 'security', x.id, x.version, 3),
    /Ledger/,
  );
  await lab.stop('gateway');
  await assert.rejects(approveIncident(security, 'security', x.id, x.version, 3));
  await lab.start('gateway');
  await lab.stop('ledger');
  await assert.rejects(approveIncident(security, 'security', x.id, x.version, 3));
  await lab.start('ledger');
  assert.deepEqual((await detail(c, x.id)).x.approvals, []);
  const first = await approveIncident(security, 'security', x.id, x.version, 3);
  assert.deepEqual(first.approvals, ['security']);
  assert.equal((await a.sensitive()).status, 423);
  assert.equal((await a.core('sale', 'other')).status, 200);
  await assert.rejects(approveIncident(owner, 'owner', x.id, x.version, 3));
  await lab.stop('control');
  await lab.start('control');
  const next = await approveIncident(owner, 'owner', x.id, first.version, 3);
  assert.deepEqual(next.approvals, ['security', 'owner']);
  await a.find((i) => i.state === 'closed');
  assert.equal((await match({})).status, 409);
  for (const path of ['/v1/incidents', `/v1/incidents/${x.id}`]) {
    const view = await call(c, 'control', 'observer', path);
    assert.equal(view.status, 200);
    assert.doesNotMatch(JSON.stringify(view.data), /"signatures"/);
  }
  assert.equal((await a.sensitive()).status, 200);
});

test('repeated provisioning keeps separate role views and an unsigned business driver', async (t) => {
  const { c, dispose } = fixture();
  t.after(dispose);
  const tool = fileURLToPath(new URL('../tools/provision.ts', import.meta.url));
  for (let i = 0; i < 2; i++) execFileSync(process.execPath, [tool], { cwd: c.dir });
  const roles = (name: string) =>
    Object.keys(
      JSON.parse(readFileSync(join(c.dir, '.guard', 'compose', name, 'config.json'), 'utf8')).tokens,
    ).sort();
  assert.deepEqual(roles('exercise'), ['accounting', 'client', 'observer', 'registrar']);
  for (const role of reviewers)
    assert.deepEqual(roles(`review-${role}`), ['inspector', 'receipt_reader', role].sort());
  assert.deepEqual(roles('ledger'), ['accounting', 'courier', 'receipt_reader', 'recipient']);
  for (const service of ['control', 'gateway', 'detector', 'exercise']) {
    for (const role of ['courier', 'recipient']) assert.ok(!roles(service).includes(role));
  }
  assert.equal(capabilities.control.includes('inspector'), false);
  assert.ok(roles('gateway').includes('inspector'));
  assert.deepEqual(roles('shop'), ['client', 'continuity']);
  assert.ok(roles('gateway').includes('continuity'));
  for (const service of ['control', 'detector', 'bridge'])
    assert.ok(!roles(service).includes('continuity'));
  const root = join(c.dir, '.guard', 'compose');
  const readers = ['continuity', 'outlet-continuity'].map((name) =>
    readFileSync(join(root, 'operator', `${name}.token`), 'utf8').trim(),
  );
  assert.notEqual(readers[0], readers[1]);
  for (const [i, service] of ['gateway', 'shop'].entries()) {
    const config = JSON.parse(readFileSync(join(root, service, 'config.json'), 'utf8'));
    assert.ok(config.tokens.continuity === readers[i]);
    assert.ok(!Object.values(config.tokens).includes(readers[1 - i]));
    assert.ok(config.tokens.client !== readers[i] && config.front !== readers[i]);
  }
});
