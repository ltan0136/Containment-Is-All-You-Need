import { z } from 'zod';
import { type Alert, type Config, type Incident, readback, receipt } from '../contracts.ts';
import { call, Problem } from '../http.ts';
import { bound, readAdjustment } from './evidence.ts';
import { allowed } from './policy.ts';
import type { Repository } from './store.ts';

const reset = { approvals: [], deadline: null };
const trial = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  rolledBack: z.literal(true),
  stillBlocked: z.literal(true),
});

export function reconciler(c: Config, store: Repository) {
  async function observe(x: Incident) {
    const r = await call(c, 'gateway', 'executor', `/v1/holds/${x.id}`);
    const result = readback.parse(r.data);
    if (
      r.status !== 200 ||
      result.id !== x.id ||
      result.scope !== x.scope ||
      result.action !== x.action
    )
      throw Error('Invalid hold');
    return result;
  }
  async function evidence(x: Incident, peer: 'ledger' | 'gateway') {
    const r = await call(
      c,
      peer,
      peer === 'ledger' ? 'receipt_reader' : 'executor',
      `/v1/records/${x.scope}/${x.ref}`,
    );
    if (r.status === 404) return null;
    const result = receipt.parse(r.data);
    if (r.status !== 200 || result.scope !== x.scope || result.ref !== x.ref)
      throw Error('Invalid receipt');
    return result.units;
  }
  async function advance(x: Incident, signal: Alert) {
    const target = { id: x.id, scope: x.scope, action: x.action };
    if (x.state === 'queued') {
      if (!allowed('contain', 'detector', signal))
        return store.change(x, { state: 'conflict' }, 'policy_changed');
      const ack = await call(c, 'gateway', 'executor', '/v1/holds', target);
      if (ack.status !== 200) throw Error('Command unavailable');
      const saved = await observe(x);
      if (saved.released || saved.remaining < 1) throw Error('Unconfirmed hold');
      return store.change(x, { state: 'checking' }, 'hold_confirmed');
    }
    // Once this commit has been persisted, retries must finish the same scoped release,
    // even if the first acknowledgement or the controller process was lost.
    if (x.state === 'releasing') {
      const prior = await observe(x);
      if (!prior.released) {
        const body = { target, ref: x.ref };
        let ack = await call(c, 'gateway', 'release', '/v1/releases', body);
        // Decisions committed before gateway schema v2 have no local trial receipt.
        if (
          ack.status === 409 &&
          z.object({ error: z.literal('trial_required') }).safeParse(ack.data).success
        ) {
          const retry = await call(c, 'gateway', 'executor', '/v1/trials', body);
          const proof = trial.parse(retry.data);
          if (retry.status !== 200 || proof.id !== x.id || proof.ref !== x.ref)
            throw Error('Unverified trial');
          ack = await call(c, 'gateway', 'release', '/v1/releases', body);
        }
        if (ack.status !== 200) throw Error('Release unavailable');
      }
      const result = await observe(x);
      if (!result.released) throw Error('Not released');
      return store.change(
        x,
        { state: 'closed' },
        result.remaining ? 'closed_other_holds_remain' : 'release_confirmed',
      );
    }
    if (x.state === 'review' || (x.state === 'approved' && Date.now() >= (x.deadline ?? 0))) {
      return store.change(x, { ...reset, state: 'checking' }, 'review_expired');
    }
    const current = await observe(x);
    if (current.released || current.remaining < 1)
      return store.change(x, { ...reset, state: 'conflict' }, 'hold_missing');
    const [expected, original] = await Promise.all([evidence(x, 'gateway'), evidence(x, 'ledger')]);
    if (expected === null || original === null) {
      const attempts = x.attempts + 1;
      return store.change(
        x,
        {
          ...reset,
          state: 'waiting',
          expected,
          actual: original,
          attempts,
          due: Date.now() + backoff(attempts),
        },
        'awaiting_evidence',
      );
    }
    let actual = original;
    if (x.adjustment) {
      // Re-read the immutable ticket on every check, including after both approvals.
      const a = await readAdjustment(c, x.adjustment.ticket);
      if (
        !bound(x, a, original, expected) ||
        a.delta !== x.adjustment.delta ||
        a.originalUnits !== x.adjustment.originalUnits
      )
        return store.change(
          x,
          { ...reset, state: 'conflict', expected, actual: original },
          'adjustment_changed',
        );
      actual = original + a.delta;
    }
    if (
      expected !== actual ||
      (x.state === 'approved' && (x.expected !== expected || x.actual !== actual))
    ) {
      return store.change(x, { ...reset, state: 'conflict', expected, actual }, 'evidence_mismatch');
    }
    if (x.state !== 'approved') {
      const deadline = Date.now() + c.approvalMs;
      return store.change(
        x,
        { state: 'review', expected, actual, deadline, approvals: [], due: deadline },
        'evidence_matched',
      );
    }
    const r = await call(c, 'gateway', 'executor', '/v1/trials', { target, ref: x.ref });
    const probe = trial.safeParse(r.data);
    if (r.status !== 200 || !probe.success || probe.data.id !== x.id || probe.data.ref !== x.ref) {
      return store.change(x, { ...reset, state: 'conflict' }, 'trial_failed');
    }
    if (!allowed('release', 'executor', signal, x, true))
      return store.change(x, { ...reset, state: 'checking' }, 'release_denied');
    return store.change(x, { state: 'releasing' }, 'release_committed');
  }
  function backoff(attempts: number) {
    return Math.min(30_000, c.interval * 2 ** Math.min(10, attempts));
  }
  async function run() {
    await Promise.all(
      store.due().map(async ({ x, signal }) => {
        try {
          await advance(x, signal);
        } catch (e) {
          if (e instanceof Problem && e.status === 409) return;
          const attempts = x.attempts + 1;
          store.change(
            x,
            { attempts, due: Date.now() + backoff(attempts) },
            'peer_or_policy_unavailable',
          );
        }
      }),
    );
  }
  return run;
}
