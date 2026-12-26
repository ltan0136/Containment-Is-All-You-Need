import { z } from 'zod';
import { limits } from '../admission.ts';
import { type Alert, type Config, type Incident, readback, receipt, scopes } from '../contracts.ts';
import { call, Problem } from '../http.ts';
import { review } from '../review.ts';
import { awaitIssuance, witnessed } from '../witness.ts';
import { bound, readAdjustment } from './evidence.ts';
import { allowed } from './policy.ts';
import type { Repository } from './store.ts';

const reset = {
  trialFailure: undefined,
  approvals: [],
  deadline: null,
  review: undefined,
  signatures: undefined,
};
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
    const approval = { review: x.review, signatures: x.signatures };
    const target = { id: x.id, scope: x.scope, action: x.action };
    if (x.state === 'queued') {
      if (!allowed('contain', 'detector', signal))
        return store.change(x, { state: 'conflict' }, 'policy_changed');
      const ack = await call(c, 'gateway', 'executor', '/v1/holds', { ...target, ref: x.ref });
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
        // Legacy votes cannot substitute for two signed findings.
        if (!x.review) return store.change(x, { ...reset, state: 'checking' }, 'review_upgrade');
        const ack = await call(c, 'gateway', 'release', '/v1/releases', {
          target,
          ref: x.ref,
          approval,
        });
        if (ack.status === 409) return store.change(x, { ...reset, state: 'conflict' }, 'trial_failed');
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
    if (
      x.state === 'review' ||
      (x.state === 'approved' && (!x.review || Date.now() >= (x.deadline ?? 0)))
    ) {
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
      const result = await call(c, 'gateway', 'executor', `/v1/budgets/${x.scope}`);
      if (result.status !== 200) throw Error('Missing impact evidence');
      const status = z
        .object({
          scope: z.literal(x.scope),
          action: z.literal(x.action),
          usage: z.object({ jobs: z.number(), volume: z.number() }),
          safety: z.object({ generation: z.number().int().nonnegative(), manual: z.boolean() }),
        })
        .parse(result.data);
      if (status.safety.manual) throw Error('Scope under manual control');
      const usage = status.usage;
      const deadline = Date.now() + c.approvalMs;
      const facts = review.parse({
        ...target,
        ref: x.ref,
        deadline,
        revision: x.version + 1,
        generation: status.safety.generation,
        units: expected,
        ticket: x.adjustment?.ticket ?? null,
        signals: x.signalCount ?? 1,
        jobs: usage.jobs,
        exposure: usage.volume,
        unit: limits[scopes[x.scope].risk].unit,
      });
      return store.change(
        x,
        {
          state: 'review',
          expected,
          actual,
          deadline,
          approvals: [],
          due: deadline,
          review: facts,
          signatures: {},
        },
        'evidence_matched',
      );
    }
    const ledger = await call(c, 'ledger', 'receipt_reader', '/v1/attestations', x.review);
    if (ledger.status >= 500) throw Error('Witness unavailable');
    await awaitIssuance(ledger.data);
    if (!x.review || ledger.status !== 200 || !witnessed(c, x.review, ledger.data, Date.now()))
      return store.change(
        x,
        { ...reset, state: 'conflict', trialFailure: 'unverified_witness' },
        'trial_failed',
      );
    const r = await call(c, 'gateway', 'executor', '/v1/trials', {
      target,
      ref: x.ref,
      approval,
      witness: ledger.data,
    });
    const probe = trial.safeParse(r.data);
    if (r.status !== 200 || !probe.success || probe.data.id !== x.id || probe.data.ref !== x.ref) {
      return store.change(
        x,
        {
          ...reset,
          state: 'conflict',
          trialFailure: r.status === 200 ? 'invalid_readback' : 'gateway_rejected',
        },
        'trial_failed',
      );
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
