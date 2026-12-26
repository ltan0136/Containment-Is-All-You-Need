# Compare the cost of business constraints

Can a job stay under the published limit and still exceed its original order or reach the wrong recipients? Does booking a slot improve service when every job is valid?

```sh
npm run --silent business:compare
```

This offline study uses [ordered synthetic requests](../tools/business-traces.ts), the [gateway's admission function](../src/admission.ts) and the [existing scoring function](../tools/evaluation.ts). It starts no services and accepts no files, credentials, policy overrides or request streams. Each run uses an empty in-memory SQLite database. Output contains only aggregate counts, simulated times and fixed lab scope names. A successful exit verifies accounting. No policy is installed or recommended by the command.

## Matched comparisons

Three independent business pairs, four workloads and four policies produce 48 replays. The first scope in each pair receives the burst. A neighboring scope receives one valid job in each window. Every neighbor must be admitted immediately. The study covers sensitive jobs. Core continuity, holds, human control and actual booking signatures are checked separately by [resilience](resilience.md) and the [reservation exercise](reservations.md).

| Pair | One job | Applicable business check |
| --- | ---: | --- |
| M21 / M42 | 12,500 cents | Subtract all previously admitted parts from the same original order, including unconfirmed ones. Two parts exhaust a 25,000-cent order. |
| U08 / U91 | 50 recipients | Verify the approved audience, current source and per-account withdrawals. |
| F06 / F11 | 2 copies | Verify the approved audience, current source and content version before distribution. |

The same requests run under the original ceilings (`limits`), ceilings with the applicable check (`business`), ceilings with a dedicated slot (`reserved`), and both checks together (`combined`). The slot is a simulated pre-approved job at time zero, capped by the existing [reservation rules](../src/reservation-proof.ts). It occupies one job and its exact cost from both the original rolling and cumulative allowance. Only the identical job can consume the slot. Business checks still apply when enabled.

- **Mixed** fills one window with a combination of valid work and repeated excess refunds or invalid deliveries, then sends scheduled and ordinary work. The delivery cases rotate through an equal-count recipient change, stale revision, withdrawal and changed content.
- **Ordinary** fills one window with valid work, followed by one scheduled job. Watch which job waits when the claim is protected.
- **Absent** removes the scheduled arrival from the ordinary case. Its unused claim can still delay another customer.
- **Skewed** concentrates three windows of mixed demand on one scope. The peer remains lightly loaded. One risky job per target in the second window has valid business facts. This negative control measures the residual risk when underlying intent cannot be observed. A rolling allowance can clear while the cumulative limit remains exhausted.

A fixed subset of requests repeats at the next window boundary, including already accepted requests. Identical retries reuse the same debit. The fixture rejects a changed retry. Event times, order and retries are fixed before replay. The decision function never receives risk labels.

## Read the results

Compare rows within one case. `charged` is the sum of `normal.served` and `risk.exposure`. `jobs` and `peakJobs` count writes. `peak` is the maximum rolling volume. `replays` counts repeated, already accepted IDs across both scopes. The peer has a separate summary. Never total cents, recipients and copies together.

`normal.demand`, `served`, `lost` and `delayed` use the native unit. Delayed volume is a subset of served volume. Lost volume is still unserved at the end of the trace. `recoveryMs` is the longest wait until all legitimate jobs have been admitted, zero if immediate and null if demand remains unmet. This measures scheduled logical time, independent of wall-clock latency. Deltas compare with the original ceilings on the same trace. A negative `onTimeUnitsGained` means some normal work was displaced even when it eventually fit.

## What changed in the skewed trace?

| Unit | Risk with limits | Risk with checks | Normal work lost with limits | Normal work lost with checks |
| --- | ---: | ---: | ---: | ---: |
| Refund cents | 175,000 | 12,500 | 25,000 | 0 |
| Recipients | 950 | 50 | 100 | 0 |
| Report copies | 18 | 2 | 4 | 0 |

One risky job still fits each business check. It has valid terms. Adding a reservation to the check saves no additional normal work in this skewed trace.

With entirely ordinary traffic, protecting the planned job shifts the wait to another customer. In the separate absence trial, a refund of 12,500 cents, a broadcast to 50 recipients and two report copies each wait an extra 15 seconds. All eventually fit. These findings give no reason to enable reservations by default.

## Scope of the evidence

The running gateway charges a refund against the full original anchor. Partial refunds in this study are hypothetical. Every accepted part immediately consumes principal. Late confirmation cannot restore it. These experiments assign final labels to requests and measure the cost of admission. They do not establish settlement or prove that a delivery reached a person. For the actual owner, reviewer and ledger protocol, use the [delivery drill](delivery.md). Use [reconciliation](outcomes.md) to distinguish receipt evidence from local state.

These small schedules deliberately put traffic at quota edges. No field estimates real loss, throughput, fraud prevalence or legal compliance. Keep this comparison offline. Any proposal to change authorization or move balances would require separate review and independent recovery evidence.
