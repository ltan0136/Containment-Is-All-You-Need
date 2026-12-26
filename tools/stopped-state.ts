import { constants, copyFileSync, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { checkCredentials, dedicated } from '../src/cluster.ts';
import type { Service } from '../src/contracts.ts';
import { reviewers } from '../src/review.ts';

export const schemas = { gateway: 12, ledger: 5, control: 3, detector: 1 } as const;
const tables: Record<Service, string[]> = {
  gateway: [
    'operations',
    'holds',
    'trials',
    'authorized_trials',
    'clients',
    'temporary_limits',
    'takeovers',
    'reservations',
    'delivery_scopes',
    'delivery_sources',
    'withdrawals',
    'deliveries',
    'delivery_status',
    'shipments',
    'parcel_labels',
    'access_log',
  ],
  ledger: ['parcel_scans', 'delivery_observations', 'statements', 'adjustments', 'access_log'],
  control: ['incidents', 'signals', 'history', 'access_log'],
  detector: ['progress', 'recent', 'pending'],
};
export const services = Object.keys(schemas) as Service[];
const credentials = [
  'tokens.json',
  'enrollment.json',
  'witness.pem',
  ...reviewers.map((role) => `review-${role}.pem`),
  ...dedicated.map((role) => `${role}.token`),
];
export class StateError extends Error {}

export function requireState(ok: unknown, code: string): asserts ok {
  if (!ok) throw new StateError(code);
}

// Only the local four-process deployment is supported. Never discover files by following a directory tree.
export function inventory(dir: string) {
  const root = lstatSync(dir, { throwIfNoEntry: false });
  requireState(root?.isDirectory(), 'state_directory');
  const result = new Map<string, string>();
  function record(file: string, optional = false) {
    const stat = lstatSync(join(dir, file), { bigint: true, throwIfNoEntry: false });
    if (!stat) {
      if (optional) return;
      throw new StateError(`invalid_file/${file}`);
    }
    requireState(stat.isFile() && stat.nlink === 1n, `invalid_file/${file}`);
    requireState(stat.size <= (credentials.includes(file) ? 65536n : 536870912n), `oversize/${file}`);
    result.set(file, [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/'));
  }
  for (const name of credentials) record(name);
  for (const service of services) {
    record(`${service}.sqlite`);
    record(`${service}.sqlite-wal`, true);
    requireState(
      !lstatSync(join(dir, `${service}.sqlite-journal`), { throwIfNoEntry: false }),
      'unexpected_journal',
    );
  }
  return result;
}

export function copyExclusive(src: string, dest: string, name: string) {
  copyFileSync(join(src, name), join(dest, name), constants.COPYFILE_EXCL);
}

function validate(db: DatabaseSync, name: Service) {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
  const version = db.prepare('PRAGMA user_version').get()?.user_version;
  const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  requireState(version === schemas[name] && tables[name].every((t) => exists.get(t)), `schema/${name}`);
  requireState(
    db.prepare('PRAGMA integrity_check(1)').get()?.integrity_check === 'ok' &&
      !db.prepare('PRAGMA foreign_key_check').get(),
    `integrity/${name}`,
  );
}

export type Stores = Record<Service, DatabaseSync>;

// No SQLite handle ever points to the inspected state, even a read-only connection can create sidecars.
export function inspectCopy<T>(dir: string, inspect: (stores: Stores) => T): T {
  const before = inventory(dir);
  try {
    checkCredentials(dir);
  } catch {
    throw new StateError('credentials');
  }
  const temporary = realpathSync(tmpdir());
  const path = relative(realpathSync(dir), temporary);
  requireState(isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`), 'temporary_location');
  const work = mkdtempSync(join(temporary, 'guard-inspect-'));
  const stores = {} as Stores;
  try {
    for (const name of before.keys()) {
      if (!credentials.includes(name)) copyExclusive(dir, work, name);
    }
    for (const name of services) {
      try {
        const db = new DatabaseSync(join(work, `${name}.sqlite`), { readOnly: true });
        stores[name] = db;
        validate(db, name);
      } catch (e) {
        throw e instanceof StateError ? e : new StateError(`database/${name}`);
      }
    }
    const result = inspect(stores);
    requireState(isDeepStrictEqual(before, inventory(dir)), 'state_changed');
    return result;
  } finally {
    try {
      for (const db of Object.values(stores)) db.close();
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
}
