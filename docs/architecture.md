# Architecture and invariants

[Home](../README.md) · [HTTP contracts](api.md) · [Evidence](verification.md)

![Admission, local enforcement and the independent recovery path](tour/architecture.svg)

[中文结构图](tour/architecture.zh-CN.svg) · [Interactive worked examples](tour/README.md)

## Service continuity

[Service commitments](enterprise.md) define the outcomes and the evidence still needed. Different components answer different operational questions.

```mermaid
flowchart LR
    I[Outlet intake] -->|Original request| G[Gateway]
    I -->|Deferred only| Q[Bounded local queue]
    Q -->|Same key| G
    G -->|Durable effects| J[Journal]
    J --> D[Detector]
    D --> C[Controller]
    C -->|Request a hold| G
    G -.->|Commits and restrictions| O[Read-only service status]
    I -.->|Pending and review age| O
    H[Direct manual takeover] --> G
    L[Enrolled ledger] -->|Independent evidence| R[Reviewed recovery]
    A[Security and business reviewers] --> R
    R -->|Trial and readback| G
```

Follow one request through both the outlet and the journal. The queue records a promise to attempt delivery. A journal row establishes a local commit. The hold readback establishes a restriction. Each fact has its own authority. A separate receipt is needed for external outcomes. The [status reader](status.md) reads two separate projections without joining on customer identifiers or contacting the controller for authorization. Loss of the controller and loss of trust in the controller require different evidence.

## Where decisions live

| Process | Durable records | What still works if it stops |
| --- | --- | --- |
| Gateway | Operations, idempotency keys, client grants, holds, takeover generations, temporary limits, [reservations](reservations.md) and trial receipts | State survives restart. An optional outlet can take provisional requests. Only the gateway can confirm them. |
| Detector | Journal cursor, rolling observations, outbound alert queue | Operations continue. On restart the detector reads from its checkpoint. |
| Control | Signals, incident snapshots, review versions, decisions, timeline | Local holds and normal gateway operations continue. New decisions and recovery wait. |
| Ledger | Original counterparty observations, signed receipt service and append-only financial corrections | Containment continues. Unavailable evidence prevents a new release decision. |
| Optional outlet | Independent receipt mirror and bounded core request queue | Pending requests survive restart. Clients must reconcile ambiguous responses. |
| Optional analyst and proposer | No authoritative business state | The gateway enforces existing limits and expires temporary grants independently. |

The default launcher starts four service processes and passes role-specific tokens through IPC. Closing the launcher disconnects its children. The [Compose exercise](compose.md) supervises separate containers with role-specific mounts. The parent is outside the business request path. The HTTP endpoints use Fastify, strict Zod contracts and Node's SQLite API. The browser has read-only access. Separate processes on one machine deliberately model service failure without claiming host isolation.

## Event path

1. The gateway commits an operation in an immediate transaction. Normal operations define an immutable reference and an integer amount or count. A sensitive job refers to an existing normal operation. New effects are subject to manual control, all scoped holds, [per-job and aggregate limits](local-limits.md) and any valid [temporary reduction](autonomy.md). A repeated request key with the same body returns the existing sequence. A changed body is a conflict.
2. The detector reads batches of up to 100 committed records. A third sensitive job in a 15-second event-time window for one scope and reference creates an alert. The matching window for that key is cleared. The cursor and pending message commit together.
3. After the controller durably accepts the message, the detector deletes its outbox entry. The signal ID is stable across retries. Reusing an ID with a changed payload fails. The controller checks the deployment registry, rule and confidence before enqueueing a hold.
4. The controller sends the incident ID, scope, reference and action. Distinct signals about the same pending case retain separate evidence and can invalidate existing votes. The gateway holds **that action across the scope**, including new references. It retains an independent hold per incident. An explicit readback confirms the effect. The controller never needs gateway database access.
5. The controller compares the gateway record and an independently posted ledger record for the same scope and reference. Neither record is amended during reconciliation. A zero count is valid. Missing data is distinct from zero.

The [Wazuh-format intake](ingress-and-recovery.md) is a second source of signals. Its own credential authorizes only that route. The controller validates the local source assignment, timestamp, rule and reference before queuing the same type of hold. The adapter must retry failed deliveries itself. It has no access to the detector’s outbox. A separate [OTLP/HTTP route](telemetry.md) validates the matching OpenTelemetry record. The model path receives numeric observations and never interprets log text.

## Recovery

```mermaid
flowchart TD
  Q[Queued] -->|Hold readback| C[Checking]
  C -->|Incomplete| W[Waiting]
  W -->|Retry| C
  C -->|Mismatch| F[Manual investigation]
  C -->|Match| R[Review]
  R -->|Expiry| C
  R -->|Two roles| A[Approved]
  A -->|Trial failure| F
  F -->|Eligible security recheck| C
  A -->|Evidence and trial pass| X[Release committed]
  X -->|Readback| Z[Closed]
```

A mismatch keeps the hold in place. A separate financial ticket can explain an amount difference. The reviewer requests a recheck against the original amount and the incident-specific ticket. A trial failure can also be reviewed again, with no new ticket. Both paths clear all prior votes. A discrepancy in recipients or external copies stays blocked.

A review opens for five minutes. Each vote supplies the current incident version, role token and [role-bound signature](reviews.md) over the same review. The operator CLI checks the gateway and pinned ledger before signing. The write uses a version comparison in the same transaction as the history append. Expiry clears votes and requires fresh evidence. After both approvals, the controller rechecks the hold and both records. Changed or contradictory records block a release.

The gateway independently verifies the active hold, generation, original anchor, current cumulative impact, both signatures and a fresh [signed ledger match](witness.md). A trial performs a local insert under a SQLite savepoint, rolls it back, checks that no job remains, and verifies that the ordinary request still fails. This works only for database-local effects. No irreversible external action belongs inside this trial.

The durable `release_committed` event is the decision boundary. The approval window applies **before** commit. After that event, a worker finishing a prior decision first observes the hold and retries the same incident-specific command if needed. Delivery may finish after the window expires. A [manual takeover](takeover.md) fences further release attempts. After handback a command from an earlier generation requires a fresh review unless the release already committed at the gateway. A retired ID cannot be reactivated. Closing one case leaves unrelated restrictions intact.

## Disruption and bounded actions

- [Signed peer reports](federation.md) can corroborate local pressure. Two independent positive reports still need matching local demand and an explicitly enabled gateway. No remote site can write a local hold.
- [Outlet intake](degraded-service.md) retains only the registered core operation during a partition. The original request key and gateway sequence must agree before the outlet records completion.
- [Minimum service verification](resilience.md) checks every scope during repeated business requests, including the interval between signed takeover and independent handback. The [asset inventory](operations.md) shows sampled conditions and targets separately.

## Limits and follow-up experiments

- A queued instruction is not proof of enforcement. An unavailable controller cannot create fresh holds. [Local budgets](local-limits.md) constrain new sensitive writes without a central decision. Work already committed before detection remains in the journal.
- Backoff is bounded at 30 seconds. The worker polls up to 12 due cases at a time. This release assumes one worker and one detector per stack. A rejected detector message remains queued for operator investigation.
- An immutable receipt is a simplified authority model. A rejected replacement does not mutate the original or automatically inform the controller. Real adapters need independent authentication, evidence freshness, correction handling and business-level reconciliation.
- The supplementary ticket models a single correction per review. Its authenticity depends on the accounting writer. This lab cannot reverse a business action or retrieve data already delivered.
- Policy, application binaries, the gateway and host are trusted. The lab authenticates an enrolled ledger's statements. It cannot establish whether an enrolled peer is honest, recover a compromised host or replace independent high-availability infrastructure.

## Upstream components

[OPA Wasm](https://www.openpolicyagent.org/docs/wasm) provides policy execution. [The OPA JavaScript SDK](https://github.com/open-policy-agent/npm-opa-wasm) loads the reviewed artifact. [Node SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html) supplies persistence. [Fastify](https://github.com/fastify/fastify) and [Zod](https://github.com/colinhacks/zod) handle HTTP and validation. The controller owns application-specific decision inputs, recovery semantics and evidence requirements.
