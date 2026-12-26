# Minimum service during a sustained incident

Run `npm run --silent resilience` from a clean installation. The [driver](../tools/resilience.ts) uses fresh credentials, synthetic business data, operating-system assigned loopback ports and temporary databases. The default is 36 rounds, scheduled one second apart. `npm run --silent resilience -- 120` extends the same exercise to 120 rounds. Each round submits one core operation and then one sensitive request in each of eight scopes. No endpoint or credential is accepted as an input.

## What must keep working

The [service objectives](../src/objectives.ts) are evaluated **independently for each scope**. The run fails if any scope misses a gate. `GET /v1/assets` exposes these targets even while gateway measurements are unavailable. A target is a test obligation. Observing a live process does not certify compliance.

- Complete every online core request, with at least 36 offered per scope. Compare each HTTP outcome with the database after shutdown. Report the nearest-rank p95 in milliseconds separately.
- Preserve at least four pending core requests per scope across an outlet restart. Reconcile all within 30 seconds of the gateway becoming ready. Each must match the original key, scope, reference, action, units and committed sequence. The clock includes polling and confirmation. A 202 response contributes zero confirmed operations.
- Allow no new sensitive effects under an installed hold or manual takeover. For scopes without a hold, keep every rolling 15-second window and cumulative count within the deployed [job and exposure budgets](local-limits.md). Recompute both from durable rows, including the initial jobs, up to the reviewed return to service.
- Reject an executor request to stop a core action. Keep the original restrictions across return of control. Reject recovery using the approval generation from before takeover. Require fresh evidence and votes, then verify precisely one new sensitive effect per recovered scope. Check the total row count so trial writes or duplicates cannot hide outside the sample.

## Fault sequence

1. For one scope in each industry, record independent receipts and trigger a hold with three sensitive jobs. Wait for the review. The other four scopes start without a hold.
2. Stop the detector, controller and gateway. [Eight outlet HTTP servers](../tools/partition.ts) have separate credentials and databases in the test process. Restart them while disconnected, then check that no queued request exists in the gateway database. Restore only the gateway and verify all receipts. The [container exercise](compose.md) separately tests a retail outlet in another process.
3. Drive concurrent mixed demand across more than two rolling windows with the controller and detector still down. Sensitive requests in the four unheld scopes use a new reference each round. At elapsed rounds 5, 10 and 20, exercise signed takeover, a denied core restriction and witnessed handback respectively. Verify the actual reason for each denial. Add one legitimate sensitive job per scope at the end.
4. Restore central services. Submit the old review, observe refusal, request a fresh check and complete the new reviews. `recoveryMs` includes service startup, stale decisions, automated votes, trials and readback. It excludes real human deliberation.

## Default workload and cost

These expected counts apply to the 36-round synthetic workload. A, B and C are [calculated baselines](evaluation.md) for identical demand. C remembers a hold after three sensitive observations for the same reference, including the prelude. The live gateway D uses actual time and durable admission checks. The exposed quantities below count only the **scored risky requests**. The three trigger effects in each held scope and the single post-recovery probe are outside that comparison.

| Unheld scope | Unit | Per request | C fixed rule | D measured at cap | Less exposure vs C |
| --- | --- | ---: | ---: | ---: | ---: |
| store-B03 | member rows | 25 | 900 | 400 | 500 |
| merchant-M42 | gross cents | 12,500 | 450,000 | 200,000 | 250,000 |
| account-U91 | recipients | 50 | 1,800 | 1,000 | 800 |
| desk-F11 | external copies | 2 | 72 | 20 | 52 |

The four held scopes add zero scored exposure under both C and D. D completes 288 online core requests, the same as C and 288 more than a shutdown, plus 32 separately confirmed deferred requests. **All eight legitimate sensitive requests are denied** under D. C denies four. The demand deliberately places these requests after holds or budget exhaustion. The cumulative ceiling survives a restart and a case closure. There is no automatic replenishment. This availability cost matters even when every core objective passes.

These are gross synthetic quantities, with possible repeats. Keep units separate. This workload tests process loss, local command constraints and recovery on one machine. It cannot establish real loss avoided, site independence, saturation throughput, production service levels or safety after host or gateway compromise. See the [three-site experiment](federation.md), [agent comparison](agent-comparison.md) and [trust boundary](../SECURITY.md) for the other assumptions.
