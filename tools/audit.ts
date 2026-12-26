import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export function accessReport(dir: string) {
  return (['gateway', 'control', 'ledger'] as const).map((service) => {
    const db = new DatabaseSync(join(dir, `${service}.sqlite`), { readOnly: true });
    try {
      const check = db.prepare('PRAGMA quick_check').get();
      if (check?.quick_check !== 'ok') throw Error('Database integrity check failed');
      const totals = db
        .prepare(
          'SELECT actor,method,route,status,count(*) AS requests FROM access_log GROUP BY actor,method,route,status ORDER BY actor,method,route,status',
        )
        .all();
      return { service, totals };
    } finally {
      db.close();
    }
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(accessReport(resolve('.guard')), null, 2));
