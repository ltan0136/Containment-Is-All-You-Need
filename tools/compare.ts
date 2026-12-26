import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Decide, singleAgent, step } from '../src/analysis/agent.ts';
import { confusion } from '../src/analysis/benchmark.ts';
import { episodes } from '../src/analysis/episodes.ts';
import { impact } from '../src/analysis/impact.ts';
import { trainPlanner } from '../src/analysis/planner.ts';
import { createTeam } from '../src/analysis/team.ts';
import { call } from '../src/http.ts';
import { eligible } from '../src/leases.ts';
import { fixture } from '../tests/stack.ts';
import { client } from './client.ts';
import { type Attempt, reference, score, verifyRows, workload } from './evaluation.ts';

const name = 'store-A17';
const peer = 'store-B03';
async function live(trace: Attempt[], atJob: number, decide?: Decide) {
  const { lab, c, dispose } = fixture();
  try {
    if (decide) c.autonomy = name;
    await lab.start('gateway');
    const anchors = new Set<string>();
    for (const item of trace) {
      if (item.kind === 'core' || anchors.has(item.ref)) continue;
      const res = await client(c, item.scope, item.ref, 20).core();
      assert.equal(res.status, 200);
      anchors.add(item.ref);
    }
    const statuses: number[] = [];
    let observed = 0;
    let agent: Awaited<ReturnType<typeof step>> | undefined;
    const start = performance.now();
    for (const item of trace) {
      const { requestId, scope, ref, kind } = item;
      const r =
        kind === 'risk'
          ? await call(c, 'gateway', 'client', '/v1/operations', {
              scope,
              ref,
              requestId,
              action: 'export_members',
              quantity: item.exposure,
            })
          : kind === 'core'
            ? await client(c, scope, ref, 20).core(requestId)
            : await client(c, scope, ref, 20).sensitive(requestId);
      statuses.push(r.status);
      if (kind === 'risk' && ++observed === atJob && decide) {
        agent = await step(name, (role, url, body) => call(c, 'gateway', role, url, body), decide);
        if (agent.submitted) assert.equal(agent.status, 200);
      }
    }
    const elapsedMs = Math.round(performance.now() - start);
    assert.ok(elapsedMs < 15000, 'traffic crossed a rolling window');
    await lab.stop('gateway');
    const db = new DatabaseSync(join(c.dir, 'gateway.sqlite'), { readOnly: true });
    try {
      const rows = db
        .prepare(
          "SELECT requestId,scope,ref,action,exposure FROM operations WHERE requestId GLOB 'probe-*'",
        )
        .all();
      const committed = verifyRows(trace, statuses, rows);
      for (const [i, x] of trace.entries())
        if (x.kind === 'core' || x.scope === peer) assert.ok(committed[i]);
      return { committed, elapsedMs, decision: agent?.decision ?? 'disabled' };
    } finally {
      db.close();
    }
  } finally {
    await dispose();
  }
}

const trainStart = performance.now();
const planner = trainPlanner();
const singleReadyMs = Math.round(performance.now() - trainStart);
const teamStart = performance.now();
const team = await createTeam();
const teamReadyMs = Math.round(performance.now() - teamStart);
try {
  const splits = [];
  for (const split of ['validation', 'test'] as const) {
    const rows = episodes(split);
    const input = rows.map((x) => x.observed);
    const labels = rows.map((x) => x.risky);
    const a = performance.now();
    const single = planner(input).map((x) => x.recommendation === 'limit');
    const b = performance.now();
    const voices = await team.batch(input, 15000);
    const c = performance.now();
    const both = voices.map((x) => x === 'limit');
    assert.ok(both.some(Boolean) && both.every((x, i) => !x || single[i]));
    function compare(votes: boolean[], elapsed: number) {
      const accepted = votes.map((ok, i) => ok && eligible(input[i]));
      return {
        inferenceMs: Math.round(elapsed),
        proposals: confusion(labels, votes),
        eligible: confusion(labels, accepted),
        impact: impact(rows, accepted),
      };
    }
    splits.push({
      split,
      single: compare(single, b - a),
      team: compare(both, c - b),
      abstentions: voices.filter((x) => x === 'abstain').length,
    });
  }
  const liveResults = [];
  for (const [atJob, quantity] of [
    [3, 40],
    [10, 12],
  ] as const) {
    const trace = workload(name, peer, 1, 20, quantity);
    const D = await live(trace, atJob);
    const E1 = await live(trace, atJob, singleAgent(planner));
    const E2 = await live(trace, atJob, team.decide);
    const display = (flags: boolean[]) => {
      const malicious = score(trace, flags);
      const benign = score(
        trace.map((x) => ({ ...x, kind: x.kind === 'risk' ? ('legitimate' as const) : x.kind })),
        flags,
      );
      return { ...malicious, completedIfAllLegitimate: benign.normal.completed };
    };
    const actual = ({ decision, elapsedMs, committed }: typeof D) => ({
      decision,
      elapsedMs,
      ...display(committed),
    });
    const real = { D: actual(D), E_single: actual(E1), E_team: actual(E2) };
    assert.ok(real.E_single.risk.exposure < real.D.risk.exposure);
    assert.ok(real.E_team.risk.exposure <= real.D.risk.exposure);
    liveResults.push({
      atJob,
      quantity,
      A_open: display(reference(trace, 'open')),
      B_shutdown: display(reference(trace, 'shutdown')),
      C_fixed: display(reference(trace, 'fixed')),
      ...real,
    });
  }
  console.log(
    JSON.stringify(
      { schema: 1, synthetic: true, singleReadyMs, teamReadyMs, splits, liveResults },
      null,
      2,
    ),
  );
} finally {
  await team.close();
}
