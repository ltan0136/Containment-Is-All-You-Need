import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { auditAccess, auditUpgrade } from '../audit.ts';
import type { Alert, Config, Incident, Role } from '../contracts.ts';
import { database, transaction } from '../db.ts';
import { Problem } from '../http.ts';
import { validVote } from '../review.ts';
import { allowed, policyHash } from './policy.ts';

const signalsUpgrade = `
CREATE TABLE signals(signal_id TEXT PRIMARY KEY,incident_id TEXT NOT NULL REFERENCES incidents(id),signal TEXT NOT NULL,source TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
INSERT INTO signals SELECT signal_id,id,signal,
 CASE WHEN signal_id LIKE 'wz-%' THEN 'wazuh' ELSE 'detector' END,
 json_extract(snapshot,'$.created') FROM incidents;
CREATE INDEX signal_case ON signals(incident_id,at);
CREATE INDEX open_target ON incidents(json_extract(snapshot,'$.scope'),json_extract(snapshot,'$.ref'),json_extract(snapshot,'$.action'))
 WHERE state NOT IN ('closed','releasing');
CREATE TRIGGER no_signal_update BEFORE UPDATE ON signals BEGIN SELECT RAISE(ABORT,'append-only'); END;
CREATE TRIGGER no_signal_delete BEFORE DELETE ON signals BEGIN SELECT RAISE(ABORT,'append-only'); END;`;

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
  const db = database(c.dir, 'control', schema, [signalsUpgrade, auditUpgrade]);
  db.exec(
    "UPDATE incidents SET due=0 WHERE state='review' AND json_extract(snapshot,'$.review') IS NULL",
  );
  const retain = db.prepare('INSERT INTO signals VALUES(?,?,?,?,?)');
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
  function intake(a: Alert, source: 'detector' | 'wazuh' | 'otel' = 'detector') {
    const encoded = JSON.stringify(a);
    return transaction(db, () => {
      const prior = db
        .prepare('SELECT incident_id AS id,signal FROM signals WHERE signal_id=?')
        .get(a.id);
      if (prior) {
        if (prior.signal !== encoded) throw new Problem(409, 'event_id_reused');
        return { id: prior.id, replayed: true };
      }
      if (!allowed('contain', 'detector', a)) throw new Problem(422, 'signal_outside_policy');
      const now = Date.now();
      const open = db
        .prepare(`SELECT id FROM incidents WHERE state NOT IN ('closed','releasing')
        AND json_extract(snapshot,'$.scope')=? AND json_extract(snapshot,'$.ref')=?
        AND json_extract(snapshot,'$.action')=? ORDER BY rowid LIMIT 1`)
        .get(a.data.scope, a.data.ref, a.data.action);
      if (open) {
        const { x } = get(String(open.id));
        retain.run(a.id, x.id, encoded, source, now);
        const invalidate = x.state === 'review' || x.state === 'approved';
        const next: Incident = {
          ...x,
          signalCount: (x.signalCount ?? 1) + 1,
          updated: now,
          version: x.version + 1,
        };
        if (invalidate)
          Object.assign(next, {
            state: 'checking',
            approvals: [],
            signatures: undefined,
            review: undefined,
            deadline: null,
            due: now,
            reason: 'new_signal',
          });
        db.prepare('UPDATE incidents SET snapshot=?,state=?,due=?,version=? WHERE id=?').run(
          JSON.stringify(next),
          next.state,
          next.due,
          next.version,
          x.id,
        );
        audit(next, source, 'signal_correlated');
        return { id: x.id, replayed: false };
      }
      const x: Incident = {
        ...a.data,
        id: randomUUID(),
        alertId: a.id,
        signalCount: 1,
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
      retain.run(a.id, x.id, encoded, source, now);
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
  function approve(id: string, role: Role, version: number, proof?: string) {
    const { x, signal } = get(id);
    if (x.version !== version) throw new Problem(409, 'stale_version');
    if ((role !== 'owner' && role !== 'security') || !allowed('approve', role, signal, x)) {
      audit(x, role, 'approval_denied');
      throw new Problem(409, 'approval_not_allowed');
    }
    if (!x.review || !proof || !validVote(c, role, x.review, proof)) {
      audit(x, role, 'signature_denied');
      throw new Problem(409, 'invalid_review_signature');
    }
    const approvals = [...x.approvals, role] as Incident['approvals'];
    return change(
      x,
      {
        approvals,
        signatures: { ...x.signatures, [role]: proof },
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
      signals: db
        .prepare(
          'SELECT signal_id,source,at,signal FROM signals WHERE incident_id=? ORDER BY rowid DESC LIMIT 100',
        )
        .all(id)
        .map((row) => ({ ...row, signal: JSON.parse(String(row.signal)) })),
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
  return {
    auditAccess: (app: FastifyInstance) => auditAccess(app, db),
    intake,
    get,
    change,
    approve,
    due,
    detail,
    list,
    metrics,
    close: () => db.close(),
  };
}
export type Repository = ReturnType<typeof repository>;
