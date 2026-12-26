import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, fork } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { call } from '../src/http.ts';
import { fixture } from '../tests/stack.ts';
import { client } from './client.ts';

const runner = fileURLToPath(new URL('peers.ts', import.meta.url));
const name = 'store-A17';
function site() {
  const stack = fixture();
  const keys = generateKeyPairSync('ed25519');
  const pub = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const dir = join(stack.c.dir, 'peer');
  mkdirSync(dir, { mode: 0o700 });
  const save = (file: string, data: string) =>
    writeFileSync(join(dir, file), data, { flag: 'wx', mode: 0o600 });
  save('site.pem', keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  save('analyst.token', String(stack.c.tokens.analyst));
  function configure(options: object) {
    save('peers.json', JSON.stringify({ scope: name, gateway: stack.c.ports.gateway, ...options }));
  }
  return { ...stack, dir, pub, configure, save };
}
const local = site(),
  left = site(),
  right = site();
const children: ChildProcess[] = [];
async function listen(s: ReturnType<typeof site>) {
  s.configure({ mode: 'report', listen: 0, reader: local.pub });
  const child = fork(runner, [s.dir], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  children.push(child);
  const [message] = await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  return { key: s.pub, port: message.port };
}
function poll() {
  return JSON.parse(
    execFileSync(process.execPath, [runner, local.dir, '--once'], { encoding: 'utf8', timeout: 15000 }),
  );
}
async function pressure(s: ReturnType<typeof site>) {
  const t = client(s.c, name, 'anchor', 100);
  assert.equal((await t.core()).status, 200);
  for (let i = 0; i < 3; i++)
    assert.equal(
      (
        await call(s.c, 'gateway', 'client', '/v1/operations', {
          scope: name,
          ref: 'anchor',
          requestId: randomUUID(),
          action: 'export_members',
          quantity: 40,
        })
      ).status,
      200,
    );
  return t;
}
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, 'exit');
  child.kill('SIGKILL');
  await done;
}
try {
  local.c.autonomy = name;
  await Promise.all([local, left, right].map((s) => s.lab.start('gateway')));
  const peers = await Promise.all([listen(left), listen(right)]);
  local.save('proposer.token', String(local.c.tokens.proposer));
  local.configure({ mode: 'watch', peers });
  await pressure(left);
  const one = poll();
  assert.deepEqual(one.observations, ['pressure', 'quiet']);
  assert.equal(one.submitted, false);
  await pressure(right);
  const quiet = poll();
  assert.deepEqual(quiet.observations, ['pressure', 'pressure']);
  assert.equal(quiet.submitted, false);
  const target = await pressure(local);
  const confirmed = poll();
  assert.equal(confirmed.status, 200);
  const blocked = await call(local.c, 'gateway', 'client', '/v1/operations', {
    scope: name,
    ref: 'anchor',
    requestId: 'held',
    action: 'export_members',
    quantity: 40,
  });
  assert.deepEqual(blocked.data, { error: 'temporary_limit' });
  await stop(children[1]);
  const lost = poll();
  assert.equal(lost.submitted, false);
  assert.deepEqual(lost.observations, ['pressure', 'unavailable']);
  assert.equal((await target.core('core2', 'second')).status, 200);
  assert.equal((await target.sensitive('still-allowed')).status, 200);
  await local.lab.stop('gateway');
  const db = new DatabaseSync(join(local.c.dir, 'gateway.sqlite'), { readOnly: true });
  try {
    const effects = db
      .prepare(
        "SELECT count(*) AS jobs,sum(exposure) AS rows FROM operations WHERE action='export_members'",
      )
      .get();
    assert.equal(effects?.rows, 121);
    assert.equal(db.prepare('SELECT count(*) AS grants FROM temporary_limits').get()?.grants, 1);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM operations WHERE action='checkout'").get()?.n,
      2,
    );
    console.log(
      JSON.stringify(
        { sites: 3, controllers: 0, one, quiet, confirmed, lost, effects, checkouts: 2, grants: 1 },
        null,
        2,
      ),
    );
  } finally {
    db.close();
  }
} finally {
  await Promise.all(children.map(stop));
  await Promise.all([local.dispose(), left.dispose(), right.dispose()]);
}
