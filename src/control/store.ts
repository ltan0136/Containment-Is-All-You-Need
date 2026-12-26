import { randomUUID } from 'node:crypto';
import type { Alert, Config, Incident, Role } from '../contracts.ts';
import { database, transaction } from '../db.ts';
import { Problem } from '../http.ts';
import { allowed, policyHash } from './policy.ts';

const schema = `
CREATE TABLE incidents(
 id TEXT PRIMARY KEY, signal_id TEXT UNIQUE NOT NULL, signal TEXT NOT NULL,
 snapshot TEXT NOT NULL, state TEXT NOT NULL, due INTEGER NOT NULL, version INTEGER NOT NULL
) STRICT;
CREATE INDEX schedule ON incidents(due, state);
CREATE TABLE history(
 seq INTEGER PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id),
 at INTEGER NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL, snapshot TEXT NOT NULL,
 policy TEXT NOT NULL
) STRICT;
CREATE INDEX incident_history ON history(incident_id,seq);
CREATE TRIGGER no_update BEFORE UPDATE ON history BEGIN SELECT RAISE(ABORT,'append-only'); END;
CREATE TRIGGER no_delete BEFORE DELETE ON history BEGIN SELECT RAISE(ABORT,'append-only'); END;
`;

interface Entry {
  signal: Alert;
  x: Incident;
}
export function repository(c: Config) {
  const db = database(c.dir, 'control', schema);
  function audit(x: Incident, actor: Role, event: string) {
    db.prepare(
      'INSERT INTO history(incident_id,at,actor,event,snapshot,policy) VALUES(?,?,?,?,?,?)',
    ).run(x.id, Date.now(), actor, event, JSON.stringify(x), policyHash);
  }
  function get(id: string): Entry {
    const r = db.prepare('SELECT signal,snapshot FROM incidents WHERE id=?').get(id);
    if (!r) throw new Problem(404, 'unknown_incident');
    return { signal: JSON.parse(String(r.signal)), x: JSON.parse(String(r.snapshot)) };
  }
  function intake(a: Alert, source: 'detector' | 'wazuh' = 'detector') {
    const encoded = JSON.stringify(a);
    return transaction(db, () => {
      const prior = db.prepare('SELECT id,signal FROM incidents WHERE signal_id=?').get(a.id);
      if (prior) {
        if (prior.signal !== encoded) throw new Problem(409, 'event_id_reused');
        return { id: prior.id, replayed: true };
      }
      if (!allowed('contain', 'detector', a)) throw new Problem(422, 'signal_outside_policy');
      const now = Date.now();
      const x: Incident = {
        ...a.data,
        id: randomUUID(),
        alertId: a.id,
        state: 'queued',
        version: 1,
        created: now,
        updated: now,
        due: now,
        expected: null,
        actual: null,
        deadline: null,
        approvals: [],
        attempts: 0,
        reason: 'hold_requested',
      };
      db.prepare('INSERT INTO incidents VALUES(?,?,?,?,?,?,?)').run(
        x.id,
        a.id,
        encoded,
        JSON.stringify(x),
        x.state,
        x.due,
        x.version,
      );
      audit(x, source, x.reason);
      return { id: x.id, replayed: false };
    });
  }
  // The durable state itself is the command queue. An old worker response cannot supersede a new version.
  function change(old: Incident, patch: Partial<Incident>, reason: string, actor: Role = 'executor') {
    const now = Date.now();
    const x = {
      ...old,
      due: now,
      attempts: 0,
      ...patch,
      reason,
      updated: now,
      version: old.version + 1,
    };
    return transaction(db, () => {
      const r = db
        .prepare('UPDATE incidents SET snapshot=?,state=?,due=?,version=? WHERE id=? AND version=?')
        .run(JSON.stringify(x), x.state, x.due, x.version, x.id, old.version);
      if (!r.changes) throw new Problem(409, 'stale_version');
      audit(x, actor, reason);
      return x;
    });
  }
  function approve(id: string, role: Role, version: number) {
    const { x, signal } = get(id);
    if (x.version !== version) throw new Problem(409, 'stale_version');
    if ((role !== 'owner' && role !== 'security') || !allowed('approve', role, signal, x)) {
      audit(x, role, 'approval_denied');
      throw new Problem(409, 'approval_not_allowed');
    }
    const approvals = [...x.approvals, role] as Incident['approvals'];
    return change(
      x,
      {
        approvals,
        state: approvals.length === 2 ? 'approved' : 'review',
        due: approvals.length === 2 ? Date.now() : (x.deadline ?? 0),
      },
      'approval_recorded',
      role,
    );
  }
  function due() {
    return db
      .prepare(
        `SELECT id FROM incidents WHERE due<=? AND state NOT IN ('closed','conflict') ORDER BY due,rowid LIMIT 12`,
      )
      .all(Date.now())
      .map((r) => get(String(r.id)));
  }
  function detail(id: string) {
    return {
      ...get(id),
      history: db
        .prepare(
          'SELECT seq,at,actor,event,snapshot,policy FROM history WHERE incident_id=? ORDER BY seq DESC LIMIT 200',
        )
        .all(id)
        .reverse()
        .map((row) => ({ ...row, snapshot: JSON.parse(String(row.snapshot)) })),
    };
  }
  function list() {
    return db
      .prepare('SELECT snapshot FROM incidents ORDER BY rowid DESC LIMIT 100')
      .all()
      .map((row) => JSON.parse(String(row.snapshot)) as Incident);
  }
  function metrics() {
    const lines = ['# TYPE boundary_incidents gauge'];
    for (const row of db
      .prepare('SELECT state,count(*) AS n FROM incidents GROUP BY state ORDER BY state')
      .all())
      lines.push(`boundary_incidents{state="${row.state}"} ${row.n}`);
    lines.push('# TYPE boundary_transitions_total counter');
    for (const row of db
      .prepare('SELECT event,count(*) AS n FROM history GROUP BY event ORDER BY event')
      .all())
      lines.push(`boundary_transitions_total{event="${row.event}"} ${row.n}`);
    return `${lines.join('\n')}\n`;
  }
  return { intake, get, change, approve, due, detail, list, metrics, close: () => db.close() };
}
export type Repository = ReturnType<typeof repository>;
