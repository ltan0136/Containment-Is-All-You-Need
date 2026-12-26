import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { jobLimits, limits } from './admission.ts';
import { type Observation, observation } from './analysis/features.ts';
import { id, type Scope, scope, scopes } from './contracts.ts';
import { Problem } from './http.ts';

export const leaseUpgrade = `
CREATE TABLE temporary_limits (
 id TEXT PRIMARY KEY, scope TEXT NOT NULL, issued INTEGER NOT NULL,
 expires INTEGER NOT NULL, proposal TEXT NOT NULL
) STRICT;
CREATE INDEX by_issuance ON temporary_limits(issued);
CREATE INDEX by_target ON temporary_limits(scope, expires);
`;
export const proposal = z.strictObject({
  id,
  scope,
  request: z.literal('tighten'),
  observedAt: z.number().int().positive(),
  observation,
});
export const cooldownMs = 60000;
export const freshnessMs = 3000;

// No scores, arbitrary caps, action names, durations, votes or release instructions are accepted.
export function eligible(s: Observation) {
  const pressure = Math.max(s.jobs / s.maxJobs, s.volume / s.maxVolume);
  return s.jobs >= 3 && pressure >= 0.5 && pressure < 1 && (s.peak >= 3 || s.refs >= 8);
}
export function ceilings(name: Scope) {
  return {
    jobs: Math.ceil(jobLimits.window * 0.75),
    volume: Math.ceil(limits[scopes[name].risk].window * 0.75),
  };
}

export function leases(
  db: DatabaseSync,
  enabled: Scope | undefined,
  sample: (scope: Scope, now: number) => Observation,
) {
  const old = db.prepare('SELECT * FROM temporary_limits WHERE id=?');
  const last = db.prepare('SELECT issued FROM temporary_limits ORDER BY issued DESC LIMIT 1');
  const current = db.prepare(
    'SELECT id,issued,expires FROM temporary_limits WHERE scope=? AND issued<=? AND expires>? ORDER BY issued DESC LIMIT 1',
  );
  const held = db.prepare('SELECT 1 FROM holds WHERE scope=? AND released=0');
  const grant = db.prepare(
    'INSERT INTO temporary_limits(id,scope,issued,expires,proposal) VALUES (?,?,?,?,?)',
  );
  function active(name: Scope, now: number) {
    const row = current.get(name, now, now);
    return row ? { id: row.id, issued: row.issued, expires: row.expires, ...ceilings(name) } : null;
  }
  // The caller holds the gateway write transaction from re-observation through issuance.
  function request(body: unknown, now: number) {
    const p = proposal.parse(body);
    const name = p.scope;
    const proof = JSON.stringify(p);
    const prior = old.get(p.id);
    if (prior) {
      if (prior.proposal !== proof) throw new Problem(409, 'proposal_id_reused');
      return { id: p.id, scope: name, issued: prior.issued, expires: prior.expires, replayed: true };
    }
    if (name !== enabled) throw new Problem(403, 'autonomy_disabled');
    if (p.observedAt > now || now - p.observedAt > freshnessMs)
      throw new Problem(409, 'stale_proposal');
    if (held.get(name)) throw new Problem(409, 'already_held');
    const s = sample(name, now);
    if (!isDeepStrictEqual(p.observation, s)) throw new Problem(409, 'observation_changed');
    if (!eligible(s)) throw new Problem(409, 'insufficient_pressure');
    const latest = last.get();
    if (latest && now - Number(latest.issued) < cooldownMs) throw new Problem(409, 'cooldown');
    const expires = now + jobLimits.windowMs;
    grant.run(p.id, name, now, expires, proof);
    return { id: p.id, scope: name, issued: now, expires, replayed: false };
  }
  return { active, request };
}
