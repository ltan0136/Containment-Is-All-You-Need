# Autonomous enterprise defense and business continuity

**English** · [简体中文](enterprise.zh-CN.md)　[Home](../README.md) · [Architecture](architecture.md) · [Trust boundary](../SECURITY.md)

**Mission.** Keep designated services operating through sustained disruption, partial compromise and loss of central control. Bound cumulative harm and preserve a trusted path for takeover and recovery.

**Current evidence.** Local containment, provisional intake and reviewed recovery work under specific single-host conditions. Enterprise continuity remains unproven. The five business domains exercise shared mechanisms. Adding domains, models or events alone tells us little about progress.

## Define the service first

Start with checkout from intake through confirmation. The existing outlet, gateway, detector, controller and ledger already span several failure boundaries. Use the other existing domains to test whether the same mechanisms transfer.

| Commitment | Authority | Acceptable degradation | Insufficient evidence |
| --- | --- | --- | --- |
| Keep accepting checkout requests | Outlet and gateway | Queue bounded requests when callers explicitly accept deferred completion | HTTP 202 or a live process |
| Record each sale once | Gateway transaction and outlet receipt | Reconcile the original request after response loss and keep ambiguous work under review | Successful retries or an empty queue |
| Limit member disclosure | Local gateway admission | Restrict export while checkout and unaffected work continue | A sent alert or a queued instruction |
| Retain control and recover safely | Ledger, security and business reviewers, gateway | Maintain restrictions and allow manual takeover while evidence is incomplete | A model recommendation, a single vote or a restarted service |

Checkout here ends at a local commit. External settlement or delivery needs its own independent evidence. Neither the controller nor a dashboard can certify that outcome.

## Keep the three stages and judge them by outcomes

| Stage | Existing evidence | What would advance the stage |
| --- | --- | --- |
| 1 · Deterministic defense and continuity | [Local limits](local-limits.md), [outlet intake](degraded-service.md), [direct service evidence](status.md), [sustained disruption](resilience.md) | Link observed commits and unresolved requests to the full set of unique requests due. Score each commitment separately, including delays during recovery. |
| 2 · Bounded autonomy | [Single and cooperating agents](agent-comparison.md), [temporary limits](autonomy.md), [peer signals](federation.md) | Compare current and proposed decisions on identical demand. Verify harm and collateral interruption independently. Test abstention and takeover when signals are missing, conflicting or misleading. Keep model action off by default. |
| 3 · Sustained partial compromise and trusted recovery | [Direct takeover](takeover.md), [two reviewers](reviews.md), [isolated restore](restore.md) | Separate failure domains and recovery authority. Verify service, fence stale approvals, assume control and restore in steps even with an untrustworthy controller. This requires independent administration beyond a single-host restart. |

Work can span all three stages. Stage one now has live observations. A snapshot alone cannot prove that every request due was served on time. Retain the regression checks from stages two and three.

## Follow one service through the next acceptance run

1. **Record demand.** Capture unique requests at intake, their due times and final states. Separate essential work from legitimate sensitive work. Observe an unaffected outlet alongside the restricted one.
2. **Change the failure order.** Compare losing control after a confirmed hold with new risk after losing control. Disconnection, bad advice and dishonest control are distinct conditions. Stopping a process tests only unavailability.
3. **Check local decisions.** Compare intake records, commits and effective restrictions. Measure backlog age and accumulated exposure, including work committed before detection. Identify both the unknowns and the facts that survive loss of one source.
4. **Verify takeover and recovery.** Maintain core service, reject old approvals, replay original requests and check for exactly one effect each. Reconcile the backlog, tracking the oldest unresolved item and outstanding human decisions. Observation never authorizes recovery.

| Report separately | Reproducible baseline | Evidence still needed |
| --- | --- | --- |
| Essential service | The [36-round exercise](resilience.md) completes 288 online requests across eight scopes and reconciles 32 deferred requests separately | Unique requests completed on time divided by unique requests due, longest interruption and oldest unresolved request. Report unknown when the denominator is missing. |
| Harm and cost | No new sensitive effects in held scopes during measurement. Eight legitimate sensitive denials versus four estimated with fixed rules | Exposure over the entire incident and the scope and duration of wrongful restrictions. Keep cents, rows, recipients and copies separate. |
| Control and recovery | The [restore exercise](restore.md) checks stale decisions, duplicate requests and incomplete copies | Time for an independent operator to take control, the last verifiable commit, and missing or repeated effects after recovery. Include human waiting time. |

A known duplicate debit, a prohibited commit under an active hold or an unverified release fails the run. Missing evidence leaves the affected result unknown. It cannot pass. The existing resilience exercise applies its 30-second limit only after gateway readiness. The separate service drill below also measures the earlier wait. Service owners must set any real deadlines, loss tolerances and recovery objectives separately.

## Measure the whole wait

Run the local lab with the controller and detector stopped. Ten outlets submit four requests each while the gateway is unavailable. Restart the outlets, verify pending work and restore the gateway. No live installation, model, external account or release authority is involved.

```sh
npm run service:drill
npm run service:drill -- --outage-ms 5000 --deadline-ms 4500
```

The second command intentionally misses its deadline and exits 1. It inserts five seconds before restart after all requests have queued. Both runs keep the existing 30-second post-readiness objective. The configurable business deadline defaults to 30 seconds and accepts 1–300000 ms. The additional pause accepts 0–5000 ms. These are illustrative lab limits.

- **Service owners** see the whole wait on one monotonic clock, starting immediately before submission and ending after outlet status and matching gateway confirmation are observed. It includes polling time. The interval from the stop request to readiness includes shutdown, setup and restart. Neither interval measures an external settlement or the longest production interruption.
- **Recovery operations** see a separate interval from gateway readiness to each observed confirmation. A quick replay cannot erase an earlier delay. Either missed objective fails the run.
- **Reconciliation** matches the planned workload with independent reads of the outlet receipt and gateway journal, including sequence, action, reference and quantity. Duplicate or conflicting effects fail. Missing evidence stays unknown. The JSON omits all per-request identifiers. Team labels suggest review only.

`onTime` covers verified tasks in the planned workload, including early completions. `due` covers only deadlines reached when observation stops. A missing start makes that denominator unknown. `dueOnTimeRate` is null with no due work or incomplete reconciliation. A verified breach takes precedence over unknowns, which remain visible. Exit 0 requires both objectives and complete evidence. Exit 2 indicates unknown or an unavailable exercise. An aborted lab produces no success report.

## Development order

1. **Observe the service directly.** [Read the gateway and outlet](status.md) independently of the controller. Verify which holds took effect before disconnection, which appeared only after reconnection, and which requests still require review. A failed read must leave business writes independent.
2. **Evaluate bounded autonomy on that service.** Measure local limits and temporary reductions against those outcomes before considering broader authority. One-off telemetry handoffs, offline comparisons and model scores each provide partial evidence.
3. **Separate trusted recovery from common failures.** Separate credentials, checkpoint custody and operator responsibilities before testing host failure and handback. Leave claims open until those conditions exist.

Pause expansion driven only by the number of scenarios or rules, or by an isolated model score. Keep the existing exercises as regression tests. Continue correctness fixes and dependency maintenance. For new capabilities, identify the service protected, harm reduced, authority added and the conditions for stopping or reverting.
