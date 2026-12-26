import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Service } from './contracts.ts';

export function database(dir: string, service: Service, sql: string) {
  const db = new DatabaseSync(join(dir, `${service}.sqlite`));
  db.exec(
    'PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;',
  );
  transaction(db, () => {
    const v = db.prepare('PRAGMA user_version').get()?.user_version;
    if (v === 0) {
      db.exec(sql);
      db.exec('PRAGMA user_version=1');
    } else if (v !== 1) throw Error('Unsupported database schema');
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
