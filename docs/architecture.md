# Architecture and invariants

[Home](../README.md) · [HTTP contracts](api.md) · [Evidence](verification.md)

## Where decisions live

| Process | Durable records | What still works if it stops |
| --- | --- | --- |
| Gateway | Operations, request keys, per-incident holds and release markers | Existing records survive restart. The lab has no standby gateway. |
| Detector | Journal cursor, rolling observations, outbound alert queue | Operations continue. On restart the detector reads from its checkpoint. |
| Control | Signals, incident snapshots, review versions, decisions, timeline | Local holds and normal gateway operations continue. New decisions and recovery wait. |
| Ledger | Original counterparty observations and append-only financial corrections | Containment continues. Unavailable evidence prevents a new release decision. |

One parent starts child processes and passes the required role tokens through IPC. The parent is outside the business request path. The HTTP endpoints use Fastify, strict Zod contracts and Node's SQLite API. The browser has read-only access. Separate processes on one machine deliberately model service failure without claiming host isolation.

## Event path

1. The gateway commits an operation in an immediate transaction. Normal operations define an immutable reference and an integer amount or count. A sensitive job refers to an existing normal operation. A repeated request key with the same body returns the existing sequence. A changed body is a conflict.
2. The detector reads batches of up to 100 committed records. A third sensitive job in a 15-second event-time window for one scope and reference creates an alert. The matching window for that key is cleared. The cursor and pending message commit together.
3. After the controller durably accepts the message, the detector deletes its outbox entry. The signal ID is stable across retries. Reusing an ID with a changed payload fails. The controller checks the deployment registry, rule and confidence before enqueueing a hold.
4. The controller sends the incident ID, scope and action. The gateway holds **that action across the scope**, including new references. It retains an independent hold per incident. An explicit readback confirms the effect. The controller never needs gateway database access.
5. The controller compares the gateway record and an independently posted ledger record for the same scope and reference. Neither record is amended during reconciliation. A zero count is valid. Missing data is distinct from zero.

The [Wazuh-format intake](ingress-and-recovery.md) is a second source of signals. Its own credential authorizes only that route. The controller validates the local source assignment, timestamp, rule and reference before queuing the same type of hold. The adapter must retry failed deliveries itself. It has no access to the detector’s outbox.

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

A review opens for five minutes. Each vote supplies the current incident version and a role token. The write uses a version comparison in the same transaction as the history append. Expiry clears votes and requires fresh evidence. After both approvals, the controller rechecks the hold and both records. Changed or contradictory records block a release.

A trial performs a local insert under a SQLite savepoint, rolls it back, checks that no job remains, and verifies that the ordinary request still fails. This works only for database-local effects. No irreversible external action belongs inside this trial.

The durable `release_committed` event is the decision boundary. The approval window applies **before** commit. After that event, a worker finishing a prior decision first observes the hold and retries the same incident-specific command if needed. Delivery may finish after the window expires. A retired ID cannot be reactivated. Closing one case leaves unrelated restrictions intact.

## Limits and follow-up experiments

- A queued instruction is not proof of enforcement. An unavailable controller cannot create fresh holds. [Local budgets](local-limits.md) constrain new sensitive writes without a central decision. Work already committed before detection remains in the journal.
- Backoff is bounded at 30 seconds. The worker polls up to 12 due cases at a time. This release assumes one worker and one detector per stack. A rejected detector message remains queued for operator investigation.
- An immutable receipt is a simplified authority model. A rejected replacement does not mutate the original or automatically inform the controller. Real adapters need independent authentication, evidence freshness, correction handling and business-level reconciliation.
- The supplementary ticket models a single correction per review. Its authenticity depends on the accounting writer. This lab cannot reverse a business action or retrieve data already delivered.
- Policy, application binaries, the gateway and host are trusted. External evidence authentication, adversarial hosts, high availability and safe restoration after full credential compromise remain open work.

## Upstream components

[OPA Wasm](https://www.openpolicyagent.org/docs/wasm) provides policy execution. [The OPA JavaScript SDK](https://github.com/open-policy-agent/npm-opa-wasm) loads the reviewed artifact. [Node SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html) supplies persistence. [Fastify](https://github.com/fastify/fastify) and [Zod](https://github.com/colinhacks/zod) handle HTTP and validation. The controller owns application-specific decision inputs, recovery semantics and evidence requirements.
