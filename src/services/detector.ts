import { type Alert, type Config, journal, scopes } from '../contracts.ts';
import { database, transaction } from '../db.ts';
import { call, PeerTimeout, schedule } from '../http.ts';

export const WINDOW_MS = 15_000;
export const THRESHOLD = 3;

export function detector(c: Config) {
  const db = database(
    c.dir,
    'detector',
    `
   CREATE TABLE progress(cursor INTEGER NOT NULL) STRICT;
   INSERT INTO progress VALUES (0);
   CREATE TABLE recent(scope TEXT NOT NULL,ref TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
   CREATE INDEX burst ON recent(scope,ref,at);
   CREATE TABLE pending(seq INTEGER PRIMARY KEY,payload TEXT NOT NULL) STRICT;
 `,
  );
  const progress = db.prepare('SELECT cursor FROM progress');
  const expire = db.prepare('DELETE FROM recent WHERE at<?');
  const append = db.prepare('INSERT INTO recent VALUES(?,?,?)');
  const count = db.prepare('SELECT count(*) AS n FROM recent WHERE scope=? AND ref=? AND at<=?');
  const clear = db.prepare('DELETE FROM recent WHERE scope=? AND ref=?');
  const queue = db.prepare('INSERT INTO pending(seq,payload) VALUES(?,?)');
  async function poll() {
    const cursor = progress.get()?.cursor;
    const result = await call(c, 'gateway', 'journal', `/v1/journal?after=${cursor}`);
    if (result.status !== 200) throw Error('Journal unavailable');
    const batch = journal.parse(result.data);
    if (!batch.length) return;
    transaction(db, () => {
      let last = Number(cursor);
      for (const r of batch) {
        if (r.seq <= last) throw Error('Journal out of order');
        last = r.seq;
        const p = scopes[r.scope];
        if (r.action !== p.risk) continue;
        expire.run(r.at - WINDOW_MS);
        append.run(r.scope, r.ref, r.at);
        if (Number(count.get(r.scope, r.ref, r.at)?.n) < THRESHOLD) continue;
        const a: Alert = {
          id: `journal-${r.seq}`,
          rule: { id: p.rule, level: 12 },
          data: { scope: r.scope, action: r.action, ref: r.ref },
        };
        queue.run(r.seq, JSON.stringify(a));
        clear.run(r.scope, r.ref);
      }
      db.prepare('UPDATE progress SET cursor=?').run(last);
    });
  }
  async function deliver() {
    const rows = db.prepare('SELECT * FROM pending ORDER BY seq LIMIT 20').all();
    for (const row of rows) {
      const result = await call(
        c,
        'control',
        'detector',
        '/v1/alerts',
        JSON.parse(String(row.payload)),
      );
      if (result.status !== 202) throw Error('Alert not acknowledged');
      db.prepare('DELETE FROM pending WHERE seq=?').run(row.seq);
    }
  }
  // The cursor and pending alerts are committed together, before any network acknowledgement.
  let failing = false;
  const cancel = schedule(c.interval, async () => {
    const settled = await Promise.allSettled([poll(), deliver()]);
    const error = settled.some((x) => x.status === 'rejected');
    if (error !== failing) {
      const timeout = settled.find((r) => r.status === 'rejected' && r.reason instanceof PeerTimeout);
      const detail = timeout?.status === 'rejected' ? ` (${timeout.reason.message})` : '';
      console.error(error ? `detector: retrying unavailable peer${detail}` : 'detector: connected');
    }
    failing = error;
  });
  return () => {
    cancel();
    db.close();
  };
}
