import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Service } from './contracts.ts';

export function database(
  dir: string,
  service: Service | 'shop',
  sql: string,
  upgrades: readonly string[] = [],
) {
  const db = new DatabaseSync(join(dir, `${service}.sqlite`));
  db.exec(
    'PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;',
  );
  transaction(db, () => {
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    const migrations = [sql, ...upgrades];
    if (!Number.isSafeInteger(version) || version < 0 || version > migrations.length)
      throw Error('Unsupported database schema');
    for (let i = version; i < migrations.length; i++) {
      db.exec(migrations[i]);
      db.exec(`PRAGMA user_version=${i + 1}`);
    }
  });
  return db;
}

// No HTTP calls or asynchronous work may run inside a transaction.
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    if (result instanceof Promise) throw Error('Async work in transaction');
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
