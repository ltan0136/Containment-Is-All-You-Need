import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { client } from '../tools/client.ts';
import { doctor, inspectState } from '../tools/doctor.ts';
import { inspectCopy, schemas } from '../tools/stopped-state.ts';
import { fixture } from './stack.ts';

function snapshot(dir: string) {
  return readdirSync(dir)
    .sort()
    .map((name) => {
      const file = join(dir, name);
      return [
        name,
        statSync(file, { bigint: true }).mtimeNs,
        createHash('sha256').update(readFileSync(file)).digest('hex'),
      ];
    });
}

test('doctor checks the policy offline, never bootstraps state and only returns safe diagnoses', async (t) => {
  const { c, dispose } = fixture();
  t.after(dispose);
  const result = await doctor();
  assert.ok(result.ok);
  assert.equal(result.targets, 10);
  assert.equal(result.state, null);
  const missing = join(c.dir, 'unknown');
  assert.equal((await doctor(missing)).error, 'state_directory');
  assert.equal(existsSync(missing), false);
  renameSync(join(c.dir, 'witness.pem'), join(c.dir, 'unavailable'));
  const before = snapshot(c.dir);
  const failed = await doctor(c.dir);
  assert.equal(failed.error, 'invalid_file/witness.pem');
  assert.deepEqual(snapshot(c.dir), before);
  assert.ok(!JSON.stringify(failed).includes(c.dir));
});

test('inspect stopped WAL state without side effects and catch drift across independent stores', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  await lab.startAll();
  const a = client(c, 'store-A17', 'private-reference', 300);
  await a.record();
  await a.burst();
  const incident = await a.find((x) => x.state === 'review');
  await lab.shutdown();
  const before = snapshot(c.dir);
  assert.ok(before.some(([name]) => name === 'gateway.sqlite-wal'));
  const report = inspectState(c.dir);
  assert.equal(report.receipts, 1);
  assert.equal(report.journal.last, 4);
  assert.equal(report.journal.cursor, 4);
  assert.equal(report.scopes[0].volume, 3);
  assert.equal(report.scopes[0].activeHolds, 1);
  assert.deepEqual(snapshot(c.dir), before);
  for (const value of [incident.id, incident.ref, c.reviewKeys.owner, c.tokens.client]) {
    assert.ok(value && !JSON.stringify(report).includes(value));
  }
  function change(service: string, sql: string) {
    const db = new DatabaseSync(join(c.dir, `${service}.sqlite`));
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
  }
  change('detector', 'UPDATE progress SET cursor=42');
  assert.equal((await doctor(c.dir)).error, 'detector_cursor');
  change('detector', 'UPDATE progress SET cursor=4');
  change('gateway', 'UPDATE holds SET released=1');
  assert.equal((await doctor(c.dir)).error, 'hold_mismatch');
  change(
    'gateway',
    'UPDATE holds SET released=0; UPDATE operations SET exposure=0 WHERE units IS NULL',
  );
  assert.equal((await doctor(c.dir)).error, 'operation_volume');
  change('gateway', 'UPDATE operations SET exposure=1 WHERE units IS NULL');
  assert.throws(
    () =>
      inspectCopy(c.dir, () => {
        change('ledger', 'PRAGMA user_version=99');
      }),
    /state_changed/,
  );
  assert.equal((await doctor(c.dir)).error, 'schema/ledger');
  change('ledger', 'PRAGMA user_version=3');
  assert.equal((await doctor(c.dir)).error, 'schema/ledger');
  change('ledger', `PRAGMA user_version=${schemas.ledger}`);
  assert.ok((await doctor(c.dir)).ok);
  writeFileSync(join(c.dir, 'review-owner.pem'), c.reviewKeys.owner);
  assert.equal((await doctor(c.dir)).error, 'credentials');
});
