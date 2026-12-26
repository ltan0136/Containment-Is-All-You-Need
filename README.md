# Containment Is All You Need

**A cyber defense lab for containing incidents, keeping essential services online and verifying when it is safe to resume an operation.**

[简体中文](README.zh-CN.md) · [Case study in Chinese](docs/case-study.md) · [Architecture](docs/architecture.md) · [Alert intake and recovery](docs/ingress-and-recovery.md) · [Verification](docs/verification.md) · [Trust model](SECURITY.md)

A store starts exporting member records in bulk. Can you block exports at that store, keep its checkouts running and keep the restriction in force if the controller goes offline?

The gateway enforces one restriction per incident. Open Policy Agent (OPA) decides which operations qualify. A release requires matching evidence from two services, separate approvals from security and the business owner, a rollback-only trial and confirmation from the gateway. The same workflow covers payments, social messaging, retail and bank reporting.

The four processes communicate over HTTP on loopback and use four separate SQLite databases. Business operations create synthetic database records. No external payment, identity, messaging or security system is connected.

![Read-only incident console showing a separate financial adjustment and two pending approvals](docs/console.png)

*The local console uses synthetic data. This payment incident is still on hold after a correction of 1,800 cents. Both reviewers must approve it.*

Run `npm run resilience` after installation to check [minimum service across eight scopes](docs/resilience.md). The exercise combines outlet restart, controller loss, local limits, manual takeover and reviewed recovery. It counts both preserved requests and legitimate work denied.

## Run the failure experiment

Read the [threat model and three-stage roadmap](docs/threat-model.md). Run `npm run evaluate` after installation for [matched workloads and exposure measurements](docs/evaluation.md), including an outage that begins before detection.

Use **Node.js 24.24.0** and npm. From a clean checkout, run the following commands.

```sh
npm ci --ignore-scripts
npm run replay
npm run case-study
npm run demo
npm run continuity
```

`npm run replay` classifies seven synthetic Wazuh-format records offline. Three meet the policy. The output separates duplicates, conflicting IDs, unregistered sources and policy rejections. The command takes no enforcement action.

`npm run case-study` sends a current alert to the local controller. A financial discrepancy can be reconciled with an additional receipt and fresh approvals. A copy of a bank report already sent to an external recipient cannot be offset with a financial adjustment. See [HTTP contracts](docs/api.md) for the two distinct intake paths.

`npm run demo` starts ephemeral processes, triggers a real journal rule, kills the controller, restarts the gateway, and checks both the allowed and restricted paths. It also demonstrates a bank disclosure mismatch. The script runs both approval roles with separate local tokens.

`npm run continuity` sends four concurrent streams of requests after a hold is confirmed and the controller is stopped. It checks HTTP results and independently queries the gateway database after shutdown. The three live experiments exit nonzero on a failed assertion and remove their temporary state.

| Request after controller shutdown | Expected HTTP status | Expected new rows |
| --- | --- | ---: |
| A17 checkout, 100 attempts | 200 | 100 |
| A17 member export, 100 attempts | 423 | 0 |
| B03 checkout, 100 attempts | 200 | 100 |
| B03 member export, 100 attempts | 200 | 100 |

The first three synthetic exports **precede** detection. This experiment measures the persistence and scope of an existing restriction. It does not estimate detection accuracy or protection against unknown attacks.

The gateway also applies [per-job, rolling and cumulative exposure limits](docs/local-limits.md) before detection, even if both control and detection are offline. A hold writer cannot retire a hold. Review the migration notes before opening an existing state directory.

## Follow one incident

```mermaid
flowchart TD
  A[Application client] -->|Operations| G[Business gateway]
  G -->|Committed journal| D[Detector]
  D -->|Durable alert| C[Controller and OPA]
  I[Synthetic Wazuh alert] -->|Source and reference checks| C
  C -->|Hold and readback| G
  W[Counterparty] -->|Receipt| L[Witness ledger]
  L -->|Observed units| C
  R[Two reviewer roles] -->|Versioned approvals| C
  C -->|Timeline| V[Read-only console]
```

Start a persistent stack in terminal one.

```sh
npm start
```

Wait for the listening address. In terminal two, in the same directory, run the following commands.

```sh
npm run example
npm run operator -- viewer
```

Open [the local console](http://127.0.0.1:8410/) and paste the local observer token. The console is in Chinese. It polls read-only endpoints, shows the two records and exports the selected timeline. The token stays in memory for the page session.

The example prints an incident ID and versioned commands. Inspect the evidence and independently check the scope exposure total. Each reviewer must supply the current version and confirmed total. The [gateway verifies two signatures](docs/reviews.md) over the same business impact. Refresh after any stale response. Approvals expire after five minutes.

```sh
npm run operator -- list
npm run example -- merchant-M21
npm run example -- account-U08
npm run example -- desk-F06
```

Finish a scope's existing review before repeating the example for that scope. Use Ctrl+C in the server terminal to stop. State survives in `.guard/`, including private tokens. Keep the directory local. [Back up existing state before upgrading](docs/ingress-and-recovery.md#upgrading-the-local-lab).

## What to review

With a running stack, use `npm run advise -- store-A17` for [local model triage](docs/analysis.md). A seeded random forest receives only numeric aggregates and has no authority to change business state. Synthetic training does not establish field accuracy.

Run `npm run benchmark` offline to compare forecast errors and missed cases on held-out episodes. The report separates risky and legitimate work that a proposed cap could withhold, in the units of each business.

The [optional agent](docs/autonomy.md) can request a 15-second reduction of sensitive capacity in one opted-in scope. The gateway applies its own independent policy. The default launcher disables proposals.

The optional [Linux Compose exercise](docs/compose.md) adds a separate retail service, scoped credentials, per-service mounts and an outage during live business requests.

[Operations](docs/operations.md) covers named business clients, expiry, revocation, asset dependencies and the read-only access audit.

| Question | Implementation | Test |
| --- | --- | --- |
| Does a Wazuh-format alert belong to this source and business record? | [Source mapping](src/integrations/wazuh.ts) and [live validation](src/services/control.ts) | [Ingress tests](tests/ingress.test.ts) |
| Can a correction release a hold without a new review? | [Evidence checks](src/control/evidence.ts) and [ledger](src/services/ledger.ts) | [Reconciliation tests](tests/reconciliation.test.ts) |
| Can an alert restrict checkout or an arbitrary scope? | [Registry](src/contracts.ts) and [Rego](policy/guard.rego) | [Policy cases](policy/guard_test.rego) |
| Can a lost acknowledgement double-apply an action? | [Reconciler](src/control/reconcile.ts) and [gateway](src/services/gateway.ts) | [Real TCP response loss](tests/recovery.test.ts) |
| Can concurrent approvals skip a reviewer or release another case? | [Versioned incident store](src/control/store.ts) | [Race and overlap tests](tests/business.test.ts) |
| Can a detector restart lose an alert during controller downtime? | [Transactional outbox](src/services/detector.ts) | [Process restart tests](tests/recovery.test.ts) |

Run `npm run check` for type checks, lint and integration tests. The reviewed Wasm artifact is included so the quick start needs no OPA installation. CI rebuilds it with a pinned OPA compiler. See [development instructions](CONTRIBUTING.md) for local verification.

Use `npm run compare` for a [matched replay of single and cooperating decision agents](docs/agent-comparison.md). Results include false interventions, missed risky work and committed effects.

Starting with gateway schema v7, [independent ledger confirmation](docs/witness.md) binds every new recovery trial to the enrolled peer and original business reference.

The [direct takeover channel](docs/takeover.md) preserves essential service under an untrusted controller. An operator can freeze a sensitive action without it and return authority only after a new witnessed decision.

Try `npm run federation` for [cooperation between three locally isolated sites](docs/federation.md). Each site keeps its credentials and journal local. Only signed pressure signals cross the reporting boundary.

[Provisional core intake](docs/degraded-service.md) can preserve a request while the gateway is unreachable. A pending request is unconfirmed until the outlet has a matching gateway sequence.

## Scope

The [telemetry integration](docs/telemetry.md) combines a Wazuh agent and manager with an OpenTelemetry Collector on internal networks. Its isolated synthetic exercise is separate from the default local stack.

The implementation uses one journal rule, a limited Wazuh JSON adapter and four domain profiles. Each reference has one original observation and a financial recheck can use one additional ticket. Services share one OS account. The lab tests process failure, retries and scoped release under those assumptions. It is unsuitable for production traffic, regulated data or delegated administrative access. See [SECURITY.md](SECURITY.md) before adapting it.

No license for the original project code has been selected in this snapshot. Third-party attribution is in [NOTICE](NOTICE).
