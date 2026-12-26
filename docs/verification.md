# What is verified

The acceptance target is narrow. An already installed restriction should survive a lost controller without turning into a blanket shutdown. The result must be visible both to a client and in durable records.

## Reproduce

Use an isolated checkout. Every test stack creates a temporary directory, independent credentials and loopback ports chosen by the OS. No production endpoint is configurable.

```sh
npm ci --ignore-scripts
npm run check
npm run replay
npm run case-study
npm run demo
npm run continuity
```

The normal commands use the checked-in policy. With OPA 1.23.3 and GNU tar on Linux, also run `npm run policy:verify`. If `opa` is outside your PATH, set `OPA` to its absolute path. The verification command tests the Rego source and checks both the manifest and compiled bytes.

| Layer | Behavior under test | Failure signal |
| --- | --- | --- |
| Rego | Authorization, matching evidence, time bounds, denied targets and roles | A rule assertion fails |
| Business API | Cross-role attempts, duplicates, simultaneous approvals, multiple holds, four business profiles | Wrong HTTP outcome, wrong case history or an unexpected durable write |
| Alert intake | Source mapping, freshness, reference lookup, deduplication, raw log minimization, offline replay | Unexpected acceptance, duplicate incident or retained sensitive field |
| Evidence review | Ledger migration, immutable correction, conflicting ledger on restore, case binding, role and version checks, privacy mismatch | Lost original, inherited approval or release without a new review |
| Process recovery | Detector and gateway restart, controller exit, lost HTTP replies, unavailable ledger, failed trial, expired approvals | Premature release, new duplicate case, missing hold or stalled recovery |
| Continuity experiment | Four lanes, 25 rounds each, four operations per round | Any wrong status, extra export or missing committed operation |

The [fault proxy](../tests/recovery.test.ts) is only linked by the test suite. To simulate a missing acknowledgement it waits for the gateway to commit its write and send a response, then drops the connection to the controller. The controller must confirm state via the normal API. No test mode in the controller instructs it to return an expected result.

## Reference run

Local verification on Linux using Node.js 24.24.0 and OPA 1.23.3 passed 23 integration tests and 26 policy tests. The integration suite includes all four profiles. These counts cover different layers and overlapping cases.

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
2. In a second terminal run `npm run example`. Wait for matching values on the console. Review the two records before each CLI vote.
3. Refresh the incident version and run the second role's command. Check that the timeline ends with a confirmed release readback.
4. Export JSON. Compare `x.id` and `x.state` with `npm run operator -- inspect ID`. Sign out and verify the observer token is gone.

## Deliberate negative results

A failed trial or unequal evidence ends in `conflict`. [A security reviewer can request a fresh check](ingress-and-recovery.md#resolve-a-financial-discrepancy) after a trial failure or with a matching financial correction. Disclosure and recipient-count mismatches remain blocked. No recheck preserves votes or grants release. An unavailable ledger may leave the case in `checking` or `waiting`. After a committed release loses its acknowledgement, `releasing` can briefly coexist with an already retired hold. The control service resolves this by reading back the same ID.
