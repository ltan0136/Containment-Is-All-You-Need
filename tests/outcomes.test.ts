import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type Bundle, bundle, reconcile } from '../tools/outcomes.ts';

const read = () => bundle.parse(JSON.parse(readFileSync('examples/outcomes.json', 'utf8')));
function subset(scope: string) {
  const b = read();
  const commits = b.commits.filter((c) => c.job.scope === scope);
  const intents = b.intents.filter((c) => c.job.scope === scope);
  const k = commits[0];
  const receipts = b.receipts.filter((r) =>
    'dispatchId' in k
      ? 'dispatchId' in r && k.dispatchId === r.dispatchId
      : 'tracking' in r && k.tracking === r.tracking,
  );
  return { ...b, commits, intents, receipts };
}
function result(b: Bundle) {
  const report = reconcile(b);
  assert.equal(report.scopes.length, 1);
  return report.scopes[0];
}
test('offline reconciliation separates completed copy counts, recipients and custody, conserving every debit', () => {
  const b = read();
  const original = structuredClone(b);
  const report = reconcile(b);
  assert.deepEqual(b, original);
  assert.deepEqual(report.duplicates, { intents: 0, commits: 0, receipts: 1 });
  assert.deepEqual(
    report.scopes.map((r) => [
      r.scope,
      r.unit,
      r.charged,
      r.outcomes.confirmed.units,
      r.outcomes.disputed.units,
      r.awaitingImport,
    ]),
    [
      ['account-U91', 'recipients', 2, 0, 2, 0],
      ['depot-L01', 'parcels', 8, 0, 8, 0],
      ['depot-L02', 'parcels', 6, 0, 0, 1],
      ['desk-F06', 'external_copies', 2, 2, 0, 0],
    ],
  );
  for (const r of report.scopes) {
    assert.equal(r.unsupportedLocal, 0);
    assert.equal(
      r.charged,
      Object.values(r.outcomes).reduce((n, x) => n + x.units, 0),
    );
    assert.equal(
      r.committed,
      Object.values(r.outcomes).reduce((n, x) => n + x.jobs, 0),
    );
  }
  assert.deepEqual(
    reconcile({ ...b, receipts: [...b.receipts].reverse(), commits: [...b.commits].reverse() }),
    report,
  );
  assert.doesNotMatch(
    JSON.stringify(report),
    /requestId|dispatchId|tracking|manifestHash|audience|[0-9a-f]{32}/,
  );
});
test('the gateway only retains the last cumulative receipt and missing independent evidence cannot confirm it', () => {
  const b = subset('desk-F06');
  const c = b.commits[0];
  assert.ok('dispatchId' in c && c.applied?.step === 2);
  assert.equal(result(b).outcomes.confirmed.jobs, 1);
  const final = c.applied;
  const first = b.receipts[0];
  assert.ok('dispatchId' in first && first.step === 1);
  const gap = result({ ...b, receipts: [final] });
  assert.equal(gap.ledger.incomplete, 1);
  assert.equal(gap.outcomes.pending.units, 2);
  const missing = result({ ...b, receipts: [] });
  assert.equal(missing.ledger.missing, 1);
  assert.equal(missing.unsupportedLocal, 1);
  assert.equal(missing.outcomes.confirmed.jobs, 0);
  c.status = 'partial';
  c.applied = first;
  assert.equal(result({ ...b, receipts: [first] }).ledger.partial, 1);
  assert.equal(result(b).awaitingImport, 1);
  c.status = 'confirmed';
  assert.equal(result(b).unsupportedLocal, 1);
  assert.equal(result(b).outcomes.confirmed.jobs, 0);
});
test('identity, version, destination, amounts and terminal history are checked independently', () => {
  const b = subset('desk-F06');
  const c = b.commits[0];
  assert.ok('dispatchId' in c && c.applied);
  const r = c.applied;
  const first = b.receipts[0];
  assert.ok('dispatchId' in first);
  const changed = 'f'.repeat(64);
  for (const patch of [
    { scope: 'desk-F11' as const },
    { requestId: changed },
    { ref: changed },
    { revision: r.revision + 1 },
    { content: changed },
    { audience: changed },
    { observed: 1 },
  ]) {
    const v = result({ ...b, receipts: [first, { ...r, ...patch }] });
    assert.equal(v.outcomes.disputed.units, 2);
    assert.equal(v.unsupportedLocal, 1);
  }
  assert.equal(result({ ...b, receipts: [first, r, { ...r, step: 3 }] }).ledger.conflict, 1);
  assert.equal(result({ ...b, receipts: [{ ...first, final: true }, r] }).ledger.conflict, 1);
  assert.equal(result({ ...b, receipts: [{ ...first, content: changed }, r] }).ledger.conflict, 1);
  assert.equal(result({ ...b, commits: [{ ...c, size: 1 }] }).ledger.conflict, 1);
});
test('parcel evidence can predate a gateway import, and both stages must match', () => {
  const b = subset('depot-L02');
  const c = b.commits[0];
  const [pickup, delivery] = b.receipts;
  assert.ok('tracking' in c && 'tracking' in pickup && 'tracking' in delivery);
  assert.equal(result(b).awaitingImport, 1);
  assert.equal(result({ ...b, receipts: [delivery] }).ledger.incomplete, 1);
  assert.equal(
    result({ ...b, receipts: [{ ...pickup, manifestHash: 'f'.repeat(64) }, delivery] }).ledger.conflict,
    1,
  );
  c.status = 'delivered';
  c.delivery = delivery;
  assert.equal(result(b).unsupportedLocal, 1);
  assert.equal(result(b).outcomes.confirmed.units, 0);
  c.pickup = pickup;
  assert.equal(result(b).outcomes.confirmed.units, 6);
  c.delivery = { ...delivery, tracking: crypto.randomUUID() };
  assert.equal(result(b).outcomes.pending.units, 6);
  c.status = 'transit';
  c.delivery = null;
  assert.equal(result({ ...b, receipts: [pickup] }).ledger.partial, 1);
  assert.equal(result(b).awaitingImport, 1);
});
test('identical duplicates collapse, while changed keys or many-to-one receipt bindings reject the entire batch', () => {
  const b = subset('depot-L02');
  const plan = b.intents[0];
  const c = b.commits[0];
  const r = b.receipts[0];
  assert.ok('tracking' in r);
  const twice = { ...b, intents: [plan, plan], commits: [c, c], receipts: [...b.receipts, r] };
  assert.deepEqual(reconcile(twice).duplicates, { intents: 1, commits: 1, receipts: 1 });
  assert.equal(result(twice).charged, 6);
  assert.throws(() => reconcile({ ...b, intents: [plan, { ...plan, size: 5 }] }), /Ambiguous/);
  assert.throws(() => reconcile({ ...b, commits: [c, { ...c, size: 5 }] }), /Ambiguous/);
  assert.throws(
    () => reconcile({ ...b, receipts: [r, { ...r, manifestHash: 'f'.repeat(64) }] }),
    /Ambiguous/,
  );
  assert.throws(
    () => reconcile({ ...b, commits: [c, { ...c, job: { ...c.job, requestId: 'f'.repeat(64) } }] }),
    /Ambiguous/,
  );
});
test('unpaired records stay visible and never authorize an effect', () => {
  const b = subset('depot-L02');
  const orphan = reconcile({ ...b, commits: [] });
  assert.equal(orphan.orphanReceipts, 2);
  assert.equal(orphan.scopes[0].intentsWithoutCommit, 1);
  assert.equal(orphan.scopes[0].charged, 0);
  const unpaired = result({ ...b, intents: [] });
  assert.equal(unpaired.ledger.unpaired, 1);
  assert.equal(unpaired.outcomes.pending.units, 6);
  assert.equal(unpaired.awaitingImport, 0);
  assert.throws(() => reconcile({ ...b, commits: [{ ...b.commits[0], size: 21 }] }));
  assert.throws(() => reconcile({ ...b, synthetic: false }));
  assert.throws(() => reconcile({ ...b, schema: 2 }));
  assert.throws(() => reconcile({ ...b, receipts: Array(4097).fill(b.receipts[0]) }));
});
test('the CLI reads only its fixed example or bounded standard input and never echoes rejected data', () => {
  const run = (input: string | Buffer, option = '--stdin') =>
    spawnSync(process.execPath, ['tools/reconcile.ts', option], {
      input,
      encoding: 'utf8',
      timeout: 10000,
    });
  const b = read();
  const valid = run(JSON.stringify(b));
  assert.equal(valid.status, 0);
  assert.deepEqual(JSON.parse(valid.stdout), reconcile(b));
  assert.equal(run('', 'unknown-file').status, 2);
  for (const input of [
    '{"secret":"private-label",',
    JSON.stringify({ ...b, secret: 'private-label' }),
    JSON.stringify(b).replace('{', '{"schema":2,'),
    Buffer.from([0xff]),
    ' '.repeat(1048577),
  ]) {
    const r = run(input);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr.trim(), 'Invalid or ambiguous synthetic evidence batch.');
  }
});
