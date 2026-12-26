# What is verified

[Service commitments and open acceptance criteria](enterprise.md) · [中文路线](enterprise.zh-CN.md)

The three stages share a requirement. An interruption should remain bounded in scope, cost and authority. Each experiment states what is simulated, what actually crosses a process boundary and which durable effects are checked. See the [trust model](../SECURITY.md) before interpreting results.

## Inspect a running service

[Read the gateway and outlet](status.md) while control is unavailable. The integration suite checks two different orders of failure. A hold that was already installed stays in effect. A new burst elsewhere during disconnection can still commit within the local limits. The new hold appears only after control returns. The outlet test separately confirms that two queued requests survive a restart, with one committed and one retained for review after reconnection. The Compose job checks the same reader against the isolated services. These counts provide no denominator for an on-time completion rate.

## Reproduce

Use an isolated checkout. Every test stack creates a temporary directory, independent credentials and loopback ports chosen by the OS. No production endpoint is configurable.

```sh
npm ci --ignore-scripts
npm run doctor
npm run reconcile
npm run business:compare
npm run check
npm run replay
npm run case-study
npm run demo
npm run continuity
npm run evaluate
npm run benchmark
npm run compare
npm run calibration
npm run federation
npm run resilience
npm run restore-drill
npm run reserve:compare
npm run delivery-drill
npm run logistics-drill
npm run tour
```

CI repeats both offline reports under Node's permission model and checks byte equality. It declares code and dependency reads plus the fixed example for reconciliation. The repeat has no file-write or child-process grant. This is a regression check within the lab. It cannot isolate an untrusted program from the host.

The normal commands use the checked-in policy. With OPA 1.23.3 and GNU tar on Linux, also run `npm run policy:verify`. If `opa` is outside your PATH, set `OPA` to its absolute path. The verification command tests the Rego source and checks both the manifest and compiled bytes.

| Layer | Behavior under test | Failure signal |
| --- | --- | --- |
| Rego | Authorization, matching evidence, time bounds, denied targets and roles | A rule assertion fails |
| Business API | Cross-role attempts, duplicates, simultaneous approvals, multiple holds, four business profiles | Wrong HTTP outcome, wrong case history or an unexpected durable write |
| Alert intake | Source mapping, freshness, reference lookup, deduplication, raw log minimization, offline replay | Unexpected acceptance, duplicate incident or retained sensitive field |
| Evidence review | Ledger migration, immutable correction, conflicting ledger on restore, case binding, role and version checks, privacy mismatch | Lost original, inherited approval or release without a new review |
| Process recovery | Detector and gateway restart, controller exit, lost HTTP replies, unavailable ledger, failed trial, expired approvals | Premature release, new duplicate case, missing hold or stalled recovery |
| Continuity experiment | Four lanes, 25 rounds each, four operations per round | Any wrong status, extra export or missing committed operation |
| [Matched demand](evaluation.md) | Four traffic cohorts, signal fan-in and authority checks | Missing core work, unverified effects or retirement with a lone executor |
| [Statistical decisions](analysis.md) | Held-out risk, forecast error, [single and cooperating agents](agent-comparison.md), opted-in gateway results | Invalid labels, unauthorized proposals, inconsistent replay or missing costs |
| [Calibration study](calibration.md) | Choose thresholds on separate draws, compare paired decisions and check each native unit | Reused split seeds, drift in baseline counts, invalid paired accounting or a candidate being activated online |
| [Site reporting](federation.md) | Distinct reporters, quiet and disconnected peers, independent local pressure | Action on remote claims alone or loss of core work |
| [Sustained disruption](resilience.md) | Eight independent objectives across four domains, gateway loss, takeover and handback | Missing or late orders, exceeded bounds, unexpected durable effects or stale authorization |
| [Warehouse custody](logistics.md) · `npm run logistics-drill` | Named inbound operations, concurrent dispatches, stage-bound scans and stock conservation | Overselling, duplicate debits, skipped pickups, unresolved handoff treated as good stock |
| [Isolated restoration](restore.md) | Reject a stale checkpoint and damaged copies, restart from a matched copy, reconcile four domains | Lost hold, duplicate effect, reset budget, missing alert or unverified return |
| [Offline outcomes](outcomes.md) | Compare detached plans, local effects, cumulative receipts and parcel handoffs. Verify the projections during the delivery and logistics drills | Unsupported confirmation, double counting, lost disputes or disclosed identifiers |
| [Business constraints](business-comparison.md) | Compare ceilings, order balances or recipient checks, reservations and both together over matched traces | Altered input, a charged replay, hidden normal loss, exceeded limits or delayed peer work |
| [Reserved capacity](reservations.md) | Same 16 traces with and without signed reservations, including absent jobs, holds and manual control | Lost core work, unchecked capacity increase or missing opportunity cost |
| [Container exercise](compose.md) | Retail outlet restart, separate reviewer mounts, one vote followed by two | Shared driver keys, lost provisional order, premature release or failed readback |
| [Telemetry](telemetry.md) | Real Wazuh and OpenTelemetry containers reporting one synthetic event | Missing delivery, loss of either signal or multiple cases |

The [fault proxy](../tests/recovery.test.ts) is only linked by the test suite. To simulate a missing acknowledgement it waits for the gateway to commit its write and send a response, then drops the connection to the controller. The controller must confirm state via the normal API. No test mode in the controller instructs it to return an expected result.

The same fixture can withhold a refund response completely or send its headers and only one byte of the body. The client distinguishes an unavailable read from a write with an unknown outcome. Deadline errors identify the peer, HTTP method and phase without copying request data. Both writes have already committed. The test reads the budget before and after gateway restart, retries the exact request and checks that a changed request cannot use the same ID. A timeout alone gives no authority to retry with a new ID. No generic transport retry is enabled.

## Reproduction notes

The [Verify workflow](../.github/workflows/ci.yml) runs separate integration, Compose and telemetry jobs on Ubuntu. The integration job runs the command sequence above, rebuilds the policy, audits runtime packages and checks that tracked files remain unchanged. Use the log for the exact revision to report test counts. The Compose and telemetry jobs use disposable isolated checkouts. Their commands are in the linked guides.

For machine-readable results use `npm run --silent evaluate`, `benchmark`, `compare`, `calibration`, `federation`, `resilience`, `restore-drill`, `reserve:compare`, `delivery-drill` or `logistics-drill` with the same npm options. Keep the Git revision, platform, Node version and complete report. The held-out comparison is descriptive. A passing pipeline does not assert that an agent outperforms the baseline.

## Controller outage after enforcement

| Cohort during controller outage | Requests | HTTP 200 | HTTP 423 | New durable rows |
| --- | ---: | ---: | ---: | ---: |
| A17 checkout | 100 | 100 | 0 | 100 |
| A17 member export | 100 | 0 | 100 | 0 |
| B03 checkout | 100 | 100 | 0 | 100 |
| B03 member export | 100 | 100 | 0 | 100 |

The continuity script stops the controller **after** a readback of the A17 hold. It then drives traffic and shuts down the remaining processes. A separate read-only connection counts rows. The A17 export total remains exactly three, the jobs committed to trigger the incident before the outage. B03 exports are intentionally spread across distinct references. The experiment isolates scope enforcement from new detection.

This is one bounded workload. It cannot estimate a global false-positive rate, real settlement integrity, sustained throughput or time to contain an adversary.

## Manual console check

1. Run `npm start`. Verify an invalid observer token fails, then connect with the locally generated viewer token.
2. In a second terminal run `npm run example`. Open the inventory and compare all ten scope targets, current usage and restrictions with `npm run operator -- assets`. Check the two receipts and total impact independently before each CLI vote.
3. Refresh the incident version and run the second role's command. Check that the timeline ends with a confirmed release readback.
4. Export JSON. Compare `x.id` and `x.state` with `npm run operator -- inspect ID`. Verify the export omits raw signatures. Sign out and verify the token and records are gone.
5. On a disposable test stack, check unavailable peers separately. A stopped ledger should leave gateway measurements readable. When any gateway read is missing, the combined restriction totals must be unknown. After controller loss the console must label the incident snapshot stale and clear the current inventory. Signing out should still clear the screen.

## Deliberate negative results

A failed trial or unequal evidence ends in `conflict`. [A security reviewer can request a fresh check](ingress-and-recovery.md#resolve-a-financial-discrepancy) after a trial failure or with a matching financial correction. Disclosure and recipient-count mismatches remain blocked. No recheck preserves votes or grants release. An unavailable ledger may leave the case in `checking` or `waiting`. After a committed release loses its acknowledgement, `releasing` can briefly coexist with an already retired hold. The control service resolves this by reading back the same ID.
