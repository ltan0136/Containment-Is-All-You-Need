import { createHash } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, readdirSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inspectState } from './doctor.ts';
import { copyExclusive, inventory, requireState } from './stopped-state.ts';

export function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'guard-rehearsal-'));
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

// The drill keeps these digests outside the archive in the trusted parent process.
// Never accept names or an expected digest from archive contents.
function digest(path: string) {
  const file = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(65536);
    const hash = createHash('sha256');
    for (;;) {
      const size = readSync(file, buf, 0, buf.length, null);
      if (!size) return hash.digest('hex');
      hash.update(buf.subarray(0, size));
    }
  } finally {
    closeSync(file);
  }
}
export function checkpoint(dir: string) {
  const before = inventory(dir);
  const files = Array.from(before.keys(), (name) => ({ name, digest: digest(join(dir, name)) }));
  const summary = inspectState(dir);
  requireState(isDeepStrictEqual(before, inventory(dir)), 'state_changed');
  return { files, summary };
}
type Checkpoint = ReturnType<typeof checkpoint>;

export function copyCheckpoint(dir: string, expected: Checkpoint, mode: 'capture' | 'restore') {
  const before = inventory(dir);
  if (mode === 'restore')
    requireState(
      isDeepStrictEqual(readdirSync(dir).sort(), [...before.keys()].sort()),
      'unexpected_file',
    );
  requireState(
    isDeepStrictEqual(
      Array.from(before.keys()),
      expected.files.map((f) => f.name),
    ),
    'checkpoint_files',
  );
  const copy = scratch();
  try {
    for (const name of before.keys()) copyExclusive(dir, copy.dir, name);
    requireState(isDeepStrictEqual(before, inventory(dir)), 'state_changed');
    for (const file of expected.files)
      requireState(digest(join(copy.dir, file.name)) === file.digest, 'checkpoint_mismatch');
    requireState(isDeepStrictEqual(inspectState(copy.dir), expected.summary), 'restored_state');
    return copy;
  } catch (e) {
    copy.dispose();
    throw e;
  }
}
