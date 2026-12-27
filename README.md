<h1 align="center">
  <img src="public/mark.svg" width="112" height="112" alt="Cora, the armored pangolin, holding a shield marked C"><br>
  Containment Is All You Need
</h1>

<p align="center"><strong>Contain the risk. Keep the core running.</strong></p>

**English** · [简体中文](README.zh-CN.md)

**v1.8.0 · Autonomous enterprise defense and business continuity**　[Roadmap and acceptance criteria](docs/enterprise.md) · [Threat model](docs/threat-model.md) · [Security](SECURITY.md)

**Central control is down. Are stores still taking payments? Which requests are waiting, which restrictions took effect, and who can safely restore service?**

Our goal is to keep designated services operating under sustained attack and partial compromise, limit cumulative harm and preserve a trusted takeover path. This single-host lab uses synthetic data. Recovery after loss of trust in the host remains unverified.

![An open business lane and a separately gated report delivery at a local gateway](docs/tour/continuity.jpg)

| Capability | Working mechanism | Evidence still needed |
| --- | --- | --- |
| Service delivery | The gateway commits each effect. Outlets can queue bounded provisional requests separately. | Long interruptions and real service deadlines under sustained load |
| Autonomous defense | Local limits and existing holds survive controller loss. Model action is off by default. | Timely reduction of new harm with acceptable collateral interruption |
| Trusted control | Direct takeover, independent ledger, two reviewers, a rollback-only trial and readback | An independently administered recovery path when the controller can no longer be trusted |

**Check an interrupted service.** In a second terminal beside `npm start`, run [`npm run status`](docs/status.md). The gateway reports recent core commits and the limits it enforces. In the [Compose setup](docs/compose.md), `docker compose run --rm --no-deps status` also reads the outlet’s oldest pending and unresolved work. Missing evidence stays unknown. Neither command needs the controller or a write credential.

**Measure the whole wait.** Run [`npm run service:drill`](docs/enterprise.md#measure-the-whole-wait) to check 40 requests across five domains, from submission at the outlet to confirmation at the gateway. The exercise separates missed business deadlines from slow replay after recovery and assigns follow-up to the relevant team.

[Architecture](docs/architecture.md) · [Evidence](docs/verification.md) · [Interactive guide](docs/tour/README.md) · [Recovery exercise](docs/restore.md)

### Explore without running services

Open [the guide](docs/tour/index.html) from a local checkout and choose **English** at the top, or open `docs/tour/index.html?lang=en` in your browser. Switch to **简体中文** and back without losing your scenario, depot checkpoint or reservation choice. The diagram and captions follow your language. Run `npm run tour` to build a [portable guide](docs/tour/README.md) at `reports/containment-tour.html`. It needs no credentials or live services.

<a name="guide-verify"></a>

## Verify current behavior and costs

[简体中文 ↗](README.zh-CN.md#guide-verify)

Use **Node.js 24.24.0** and npm from a clean checkout. The default experiments use temporary state and loopback ports. No model account, Docker daemon or OPA installation is required for these commands.

```sh
npm ci --ignore-scripts
npm run doctor
npm run check
npm run resilience
npm run restore-drill
```

[Rehearse recovery](docs/restore.md) in a fresh lab. The command checks duplicate refunds, a report discrepancy, undelivered alerts and approvals that predate manual control. It accepts no external paths.

[Offline reconciliation](docs/outcomes.md) compares approved terms, local debits and independent evidence. Run `npm run reconcile` to see how a matching receipt can still be pending at the gateway. Repeated evidence does not add a second debit.

[Compare business constraints](docs/business-comparison.md) with `npm run business:compare`. Replay the same work under four policies. Check how much normal demand was delayed or lost alongside risky admissions. Partial refunds are an offline scenario.

[Offline diagnostics](docs/doctor.md) check the policy without starting the lab. With the local stack stopped, `npm run doctor -- --state .guard` inspects an isolated copy for outstanding holds, takeover generations, usage and pending signals.

The [resilience exercise](docs/resilience.md) stops the detector, controller and gateway, restarts eight outlet servers, restores only the gateway, then runs mixed demand across multiple budget windows. A human takeover is exercised with test signatures. Returning authority invalidates pre-takeover approvals. Each scope must pass its own service objectives.

In the default 36-round workload, all **288 online core requests** complete. Another **32 provisional requests** reconcile after gateway restoration. A pending acknowledgement counts as zero completed work. The four scopes with existing holds commit zero further risky jobs during the sample. The other four show the following gross exposures.

| Scope | Core operation | Sensitive operation | Fixed rule | Live gateway |
| --- | --- | --- | ---: | ---: |
| Store B03 | Checkout | Member export | 900 rows | 400 rows |
| Merchant M42 | Collection | Batch refund | 450,000 cents | 200,000 cents |
| Account U91 | Publish | Broadcast | 1,800 recipients | 1,000 recipients |
| Desk F11 | Statement | Send report | 72 copies | 20 copies |

The fixed rule is calculated on identical demand. The gateway results are checked against committed rows. The comparison excludes the initial trigger jobs and post-recovery probes. **Eight legitimate sensitive requests are denied** by the live system, versus four under the fixed rule. The workload deliberately submits them after a hold or budget exhaustion. Cumulative budgets persist across restarts and case closure. This experiment cannot quantify real losses avoided.

[Optional reservations](docs/reservations.md) set aside at most one quarter of the existing window for verified jobs. Both reviewers and the enrolled ledger must agree. Holds, manual control and temporary limits still apply. In a separate 16-pair comparison, both arms completed 156 core operations. The reservation protected four legitimate jobs under pressure. When all four planned jobs were absent, four other legitimate jobs lost capacity. Run `npm run reserve:compare` for the individual outcomes.

<a name="guide-parcels"></a>

## What reached the recipient after a commit?

[简体中文 ↗](README.zh-CN.md#guide-parcels)

[Verified distribution](docs/delivery.md) adds opt-in recipient and version checks to bank and social scopes. Run `npm run delivery-drill` to replay a revised report, a recipient swap, a withdrawal and a changed post. Both arms committed 20 of 20 core requests. Verified scopes blocked all four disputed jobs. Of eight valid requests, four had matching final receipts, two committed with conflicting receipts and two later jobs stayed blocked. A commit alone does not prove receipt.

[Warehouse and express delivery](docs/logistics.md) adds two depots. A custody dispute suspends dispatch at one depot while both keep receiving goods.

![Warehouse staff receive goods while one parcel waits behind a barrier and a courier completes a separate delivery](docs/tour/warehouse.jpg)

The gateway stopped with **14 parcels waiting for pickup confirmation**. Courier and recipient scans continued on a separate ledger. After restoring an isolated copy, the first depot found a different destination. The second completed a separate incident review and resumed dispatch. Replaying both dispatch requests produced zero duplicate debits.

| Depot | Received | On hand | Waiting for pickup | In transit | Delivered | Disputed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L01 | 80 | 72 | 0 | 0 | 0 | 8 |
| L02 | 80 | 60 | 0 | 0 | 20 | 0 |

Each balance includes two initial lots totaling 40 parcels, four queued receipts and 36 online receipts of one parcel each. Run `npm run logistics-drill` to [reproduce the two balances](docs/logistics.md). A dispute stays charged until independent investigation. All scans are synthetic.

<a name="guide-stages"></a>

## Evidence for the three stages

[简体中文 ↗](README.zh-CN.md#guide-stages)

| Stage | Question | Run and inspect |
| --- | --- | --- |
| 1 · Deterministic defense | What happens before and after central control fails, and what can an executor do alone? | [Matched workload](docs/evaluation.md) `npm run evaluate` · [Continuity](docs/verification.md) `npm run continuity` · [Case study in Chinese](docs/case-study.md) `npm run case-study` |
| 2 · Bounded autonomy | Can a model identify pressure early enough to reduce exposure without excessive business interruption? | [Forecast and cost](docs/analysis.md) `npm run benchmark` · [Single and paired agents](docs/agent-comparison.md) `npm run compare` · [Optional action policy](docs/autonomy.md) |
| 3 · Sustained disruption | How do local sites, provisional intake and independent recovery work under partial failure? | [Three local sites](docs/federation.md) `npm run federation` · [Degraded service](docs/degraded-service.md) · [Direct takeover](docs/takeover.md) · [Longer exercise](docs/resilience.md) `npm run resilience -- 120` |

- `npm run replay` classifies seven synthetic Wazuh records offline. `npm run demo` triggers a real journal rule, stops the controller and restarts the gateway. Three sensitive effects on one reference in 15 seconds trigger the rule. Those jobs have already committed.
- [Linux Compose](docs/compose.md) isolates service state, the retail outlet and two reviewer keys. A separate [telemetry exercise](docs/telemetry.md) runs a Wazuh agent, manager and OpenTelemetry Collector on internal networks. CI runs both and rebuilds the reviewed Rego policy with pinned OPA.
- On 384 held-out synthetic episodes, the single and paired models yielded 17 and 12 eligible interventions on risky episodes respectively. Each also yielded 7 eligible interventions on legitimate demand. Automatic proposals remain **off by default**. If enabled, only one selected scope can receive a 15-second reduction at most once per minute.
- [Maintenance and slow activity](docs/calibration.md) · `npm run calibration` replays 3,072 additional synthetic episodes. Adding those families to training reduced eligible false interventions from 92 to 0, but eligible risky interventions fell from 127 to 29. Neither candidate advances. The live planner is unchanged.

<a name="guide-architecture"></a>

## Where decisions happen

[简体中文 ↗](README.zh-CN.md#guide-architecture)

![A local gateway admits writes, the detector and controller process signals, and two reviewers and a separate ledger provide evidence for recovery](docs/tour/architecture.svg)

The detector reads committed work. A third sensitive job can trigger containment but earlier effects remain. Without central control the gateway maintains existing limits. A separate [operator channel](docs/takeover.md) can still take over. [Follow the complete recovery sequence](docs/architecture.md#recovery).

<a name="guide-console"></a>

## Follow an incident

[简体中文 ↗](README.zh-CN.md#guide-console)

![Read-only console with ten scopes, two incident holds, one manual takeover, a receipt mismatch and a depot dispute](docs/tour/console.png)

*Read-only console with synthetic records. Service objectives, active restrictions and committed volumes are separate. Ledger liveness alone cannot establish a match.*

Start `npm start` in one terminal. In another terminal in the same directory run the following commands.

```sh
npm run example
npm run operator -- viewer
```

Open [the local console](http://127.0.0.1:8410/) and paste the observer token. The Chinese console shows incident evidence, scope usage, takeover and hold status. Its service objectives are targets to test separately. Exported timelines omit vote signatures.

In the [payment example](docs/console.png), the original receipt and financial adjustment remain visible while the hold awaits review.

1. Inspect the case, version and independent exposure total before following the example's commands. The [review CLI](docs/reviews.md) checks the gateway and [enrolled ledger](docs/witness.md) directly. Votes expire after five minutes.
2. Use `npm run operator -- assets` for dependencies, `npm run operator -- budget store-A17` for direct gateway status and `npm run advise -- store-A17` for read-only model advice.
3. Stop the stack with Ctrl+C. State and private keys persist under `.guard/`. [Back up the complete directory before upgrading](docs/ingress-and-recovery.md#upgrading-the-local-lab). Never publish it or forward service ports.

<a name="guide-boundaries"></a>

## Boundaries and implementation

[简体中文 ↗](README.zh-CN.md#guide-boundaries)

The gateway, underlying host, clocks and key custody remain trusted. A dishonest enrolled witness, host compromise, irreversible external effects and cross-host failover require separate controls. The local launcher shares an OS account. The experiments establish behavior under the [documented assumptions](SECURITY.md).

[Architecture](docs/architecture.md) · [API](docs/api.md) · [Limits and migration](docs/local-limits.md) · [Operations](docs/operations.md) · [Intake and recovery](docs/ingress-and-recovery.md) · [Development](CONTRIBUTING.md)

### Meet Cora

[Cora](public/mark.svg) is the pangolin carrying our shield. Her name echoes *core*. Each plate protects one area, and the C on her shield stands for both **containment** and **continuity**. When a store pauses a risky export, the checkout line keeps moving.

No license for the original project code has been selected. Third-party attribution is in [NOTICE](NOTICE).
