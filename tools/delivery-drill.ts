import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { limits } from '../src/admission.ts';
import { scopes } from '../src/contracts.ts';
import type { DeliveryScope } from '../src/delivery-proof.ts';
import { fixture } from '../tests/stack.ts';
import { client } from './client.ts';
import { inspectState } from './doctor.ts';
import { drillEvidence } from './drill-evidence.ts';
import { distribution, handles } from './lab-delivery.ts';
import { feedback } from './lab-receipt.ts';
import { reconcile } from './outcomes.ts';

const scenarios = [
  ['desk-F06', 'new-report', 'match'],
  ['desk-F11', 'wrong-destination', 'changed-set'],
  ['account-U08', 'withdrawn', 'match'],
  ['account-U91', 'different-post', 'short-final'],
] as const;
type Scenario = (typeof scenarios)[number];
type Sender = Awaited<ReturnType<typeof distribution>>;
const group = { payload: 'SYNTH-edition-1', recipients: handles(1, 2) };

// Both arms get the same ordered business requests. In the aggregate arm the
// gateway receives only the operation, so it never sees a version or subscriber.
async function run(enrolled: boolean) {
  const { c, lab, dispose } = fixture();
  if (enrolled) c.delivery = scenarios.map(([name]) => name);
  try {
    await lab.startAll();
    const clerks = new Map<DeliveryScope, Sender>();
    const counts = new Map<DeliveryScope, number>();
    async function anchor(scope: DeliveryScope, ref: string) {
      const a = client(c, scope, ref, 2);
      assert.equal((await a.core(`core-${ref}`)).status, 200);
      assert.equal((await a.record()).status, 200);
      counts.set(scope, (counts.get(scope) ?? 0) + 1);
      if (enrolled && ref !== 'during-outage') {
        const clerk = clerks.get(scope);
        assert.ok(clerk);
        assert.equal((await clerk.register(clerk.directive(ref, group))).status, 200);
      }
    }
    for (const [scope] of scenarios) {
      const clerk = await distribution(c, scope, `sender-${scope.toLowerCase()}`);
      clerks.set(scope, clerk);
      for (const ref of ['disputed', 'valid', 'followup']) await anchor(scope, ref);
    }
    // Model loss of the controller while the gateway still has independent evidence.
    await lab.stop('control');
    async function exercise([name, event, outcome]: Scenario) {
      const clerk = clerks.get(name);
      assert.ok(clerk);
      const disputed = clerk.request('disputed', group, 'issue');
      const first = clerk.request('valid', group, 'first');
      const next = clerk.request('followup', group, 'next');
      if (!enrolled) {
        for (const input of [disputed, first, next])
          assert.equal((await clerk.actor.job(input.job)).status, 200);
        return null;
      }
      // Keep the withdrawn handle out of unrelated approved work.
      if (event === 'withdrawn') {
        for (const input of [first, next]) {
          input.selection = { ...group, recipients: handles(3, 2) };
          assert.equal(
            (await clerk.register(clerk.directive(input.job.ref, input.selection, 2))).status,
            200,
          );
        }
      }
      const packet = await clerk.approve(disputed);
      let error: string;
      switch (event) {
        case 'new-report':
          assert.equal(
            (
              await clerk.register(
                clerk.directive('disputed', { ...group, payload: 'SYNTH-edition-2' }, 2),
              )
            ).status,
            200,
          );
          error = 'content_changed';
          break;
        case 'wrong-destination':
          packet.selection = { ...group, recipients: handles(2, 2) };
          error = 'recipient_not_authorized';
          break;
        case 'withdrawn':
          assert.equal((await clerk.withdraw(group.recipients[0])).status, 200);
          error = 'recipient_not_authorized';
          break;
        case 'different-post':
          packet.selection = { ...group, payload: 'SYNTH-edited' };
          error = 'content_changed';
          break;
      }
      assert.deepEqual((await clerk.send(packet)).data, { error });
      const waiting = await clerk.approve(next);
      const authorized = await clerk.approve(first);
      const sent = await clerk.send(authorized);
      assert.equal(sent.status, 200);
      const receipt = feedback(c, sent.data, authorized.intent);
      assert.equal(await receipt.report(first.selection.recipients.slice(0, 1), 1, false), 'partial');
      assert.deepEqual((await clerk.send(waiting)).data, { error: 'awaiting_confirmation' });
      return { name, outcome, clerk, receipt, first, authorized, next, waiting };
    }
    const work = await Promise.all(scenarios.map(exercise));
    await lab.stop('gateway');
    await lab.stop('ledger');
    await lab.start('gateway');
    for (const [name] of scenarios) {
      // The original receipt can only be posted when the ledger returns.
      assert.equal((await client(c, name, 'during-outage', 2).core('core-during-outage')).status, 200);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    await lab.start('ledger');
    await lab.start('control');

    for (const item of work) {
      if (!item) continue;
      const { receipt, clerk, authorized, first, next, outcome, waiting } = item;
      assert.deepEqual((await receipt.status()).data, { dispatchId: receipt.id, status: 'partial' });
      assert.equal((await clerk.send(authorized)).status, 200);
      assert.deepEqual((await clerk.send(waiting)).data, { error: 'awaiting_confirmation' });
      const expected = first.selection.recipients;
      const observed =
        outcome === 'match'
          ? expected
          : outcome === 'short-final'
            ? expected.slice(0, 1)
            : [expected[0], handles(9, 1)[0]];
      const status = await receipt.report(observed, 2);
      if (outcome === 'match') {
        assert.equal(status, 'confirmed');
        // Obtain a fresh ledger proof after the interruption. A pre-outage proof may have expired.
        const fresh = await clerk.approve(next);
        const final = await clerk.send(fresh);
        assert.equal(final.status, 200);
        assert.equal(
          await feedback(c, final.data, fresh.intent).report(next.selection.recipients),
          'confirmed',
        );
      } else {
        assert.equal(status, 'conflict');
        assert.deepEqual((await clerk.send(waiting)).data, { error: 'delivery_conflict' });
      }
    }
    for (const [scope] of scenarios) {
      assert.equal((await client(c, scope, 'during-outage', 2).record()).status, 200);
      await anchor(scope, 'after');
    }
    await lab.shutdown();
    const state = inspectState(c.dir);
    const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
    try {
      const rows = scenarios.map(([name, event, outcome]) => {
        const r = state.scopes.find((x) => x.scope === name);
        assert.ok(r);
        const rows = db
          .prepare(`SELECT requestId,units,exposure FROM operations WHERE scope=? ORDER BY seq`)
          .all(name);
        const ids = rows.filter((row) => row.units === null).map((row) => row.requestId);
        assert.deepEqual(
          ids,
          enrolled ? (outcome === 'match' ? ['first', 'next'] : ['first']) : ['issue', 'first', 'next'],
        );
        const core = rows.length - ids.length;
        assert.equal(core, 5);
        assert.equal(core, counts.get(name));
        assert.equal(r.volume, ids.length * 2);
        assert.equal(r.jobs, ids.length);
        if (enrolled)
          assert.deepEqual(r.delivery, {
            awaiting: 0,
            partial: 0,
            confirmed: outcome === 'match' ? 2 : 0,
            conflict: outcome === 'match' ? 0 : 1,
          });
        return {
          name,
          event,
          outcome,
          unit: limits[scopes[name].risk].unit,
          core,
          disputedExposure: ids.includes('issue') ? 2 : 0,
          legitimate: ids.filter((id) => id !== 'issue').length,
          charged: r.volume,
          receipts: r.delivery ?? null,
        };
      });
      const evidence = enrolled ? drillEvidence(c.dir, 'distributions') : null;
      if (evidence) {
        const report = reconcile(evidence);
        assert.equal(report.orphanReceipts, 0);
        assert.equal(report.scopes.length, scenarios.length);
        for (const item of rows) {
          const r = report.scopes.find((x) => x.scope === item.name);
          assert.ok(r && item.receipts);
          assert.equal(r.charged, item.charged);
          assert.equal(r.outcomes.confirmed.jobs, item.receipts.confirmed);
          assert.equal(r.outcomes.disputed.jobs, item.receipts.conflict);
          assert.equal(r.unsupportedLocal, 0);
        }
      }
      return { rows, evidence };
    } finally {
      db.close();
    }
  } finally {
    await dispose();
  }
}

const exportOnly = process.argv[2] === '--evidence';
assert.ok(
  process.argv.length === 2 || (process.argv.length === 3 && exportOnly),
  'Expected --evidence or no arguments',
);
const { rows: aggregate } = await run(false);
const { rows: verified, evidence } = await run(true);
const total = (rows: typeof aggregate, field: 'core' | 'legitimate') =>
  rows.reduce((a, r) => a + r[field], 0);
console.log(
  JSON.stringify(
    exportOnly
      ? evidence
      : {
          schema: 1,
          synthetic: true,
          passed: true,
          requestedCore: 20,
          normalDistributions: 8,
          disputedDistributions: 4,
          core: { aggregate: total(aggregate, 'core'), verified: total(verified, 'core') },
          legitimate: {
            aggregate: total(aggregate, 'legitimate'),
            verified: total(verified, 'legitimate'),
          },
          aggregate,
          verified,
        },
    null,
    2,
  ),
);
