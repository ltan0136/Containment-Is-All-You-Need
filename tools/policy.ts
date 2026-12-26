import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cmd = process.argv[2];
assert.ok(cmd === 'build' || cmd === 'verify');
const opa = process.env.OPA ?? 'opa';
const version = '1.23.3';
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
assert.ok(
  execFileSync(opa, ['version'], { encoding: 'utf8' }).startsWith(`Version: ${version}\n`),
  'Check the pinned OPA version',
);
for (const args of [
  ['fmt', '--fail', '-l', 'policy'],
  ['check', '--strict', 'policy'],
  ['test', 'policy'],
]) {
  execFileSync(opa, args, { stdio: 'inherit' });
}
const tmp = mkdtempSync(join(tmpdir(), 'guard-'));
try {
  const out = join(tmp, 'bundle.tgz');
  execFileSync(opa, ['build', '-t', 'wasm', '-e', 'guard/allow', '-o', out, 'policy/guard.rego']);
  const wasm = execFileSync('tar', ['-xOzf', out, '/policy.wasm']);
  const info = { version, source: hash(readFileSync('policy/guard.rego')), wasm: hash(wasm) };
  if (cmd === 'build') {
    writeFileSync('policy/guard.wasm', wasm);
    writeFileSync('policy/manifest.json', `${JSON.stringify(info, null, 2)}\n`);
  } else {
    assert.deepEqual(info, JSON.parse(readFileSync('policy/manifest.json', 'utf8')));
    assert.ok(readFileSync('policy/guard.wasm').equals(wasm), 'Wasm drift');
  }
  console.log('OPA module', info.wasm);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
