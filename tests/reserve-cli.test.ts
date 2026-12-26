import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { reservation } from '../src/reservation-proof.ts';
import { client } from '../tools/client.ts';
import { namedClient } from '../tools/lab-reserve.ts';
import { reserve } from '../tools/reserve.ts';
import { fixture } from './stack.ts';

test('local reservation CLI checks independent facts, stores no vote on disagreement and recovers lost replies', async (t) => {
  const { lab, c, dispose } = fixture();
  t.after(dispose);
  c.reserve = 'desk-F06';
  await lab.start('gateway');
  await lab.start('ledger');
  const a = client(c, c.reserve, 'case-17', 0);
  await a.core();
  const actor = await namedClient(c, c.reserve, 'desk-operator');
  writeFileSync(join(c.dir, 'client-desk-operator.token'), actor.view.tokens.client, {
    mode: 0o600,
    flag: 'wx',
  });
  const run = (...args: string[]) => reserve(c.dir, c.ports, args);
  const expected = ['desk-operator', c.reserve, 'case-17', 'schedule-17'];
  const facts = reservation.parse(await run('prepare', ...expected, '2'));
  assert.equal(facts.unit, 'external_copies');
  const id = facts.id;
  assert.deepEqual(await run('inspect', id), facts);
  await assert.rejects(run('owner', id, ...expected, '0', '1'), /do not match/);
  await assert.rejects(run('owner', id, ...expected, '0', '2'), /Ledger/);
  assert.equal(existsSync(join(c.dir, `reservation-${id}.owner.sig`)), false);
  assert.equal((await a.record()).status, 200);
  await assert.rejects(run('execute', id), /Book this job first/);
  assert.deepEqual(await run('owner', id, ...expected, '0', '2'), { id, signed: 'owner' });
  await assert.rejects(run('book', id));
  await run('security', id, ...expected, '0', '2');
  const reply = await run('book', id);
  assert.deepEqual(reply, { id, expires: facts.expires, replayed: false, status: 'reserved' });
  assert.deepEqual(await run('book', id), { ...reply, replayed: true });
  await lab.stop('ledger');
  const done = await run('execute', id);
  assert.deepEqual(done, { seq: 2, replayed: false });
  assert.deepEqual(await run('execute', id), { seq: 2, replayed: true });
  assert.deepEqual(await run('book', id), { ...reply, status: 'spent', replayed: true });
});
