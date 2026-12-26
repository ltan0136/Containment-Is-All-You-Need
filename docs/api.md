# Local HTTP contracts

The supported loopback host is `127.0.0.1`. Each protected request supplies `Authorization: Bearer <role-token>`. JSON request bodies are limited to 16 KiB. All three HTTP services expose `GET /healthz` for process liveness. No role token is needed for that check. Process liveness says nothing about the health of the other services.

The launcher creates `.guard/tokens.json`, readable by the local account. Use `npm run operator -- viewer` to access the console. Avoid printing or committing the full file. The operator CLI uses separate tokens for reviewer roles. The Wazuh-format intake has a dedicated token in `.guard/wazuh.token`. See [integration and review examples](ingress-and-recovery.md).

## Routes

| Port | Method and path | Capability | Result |
| --- | --- | --- | --- |
| 8411 | GET `/v1/continuity` | gateway continuity | [Aggregate core commits and local restrictions](status.md) across the scope registry |
| 8413 | GET `/v1/continuity` | separate outlet continuity | [Counts and oldest intake times](status.md) for pending and review queues on one outlet |
| 8411 | GET `/v1/safety/{scope}` | guardian | Direct scope status, generation and impact |
| 8411 | POST `/v1/safety/freeze` | guardian | [Security-signed takeover](takeover.md) |
| 8411 | POST `/v1/safety/prepare` | guardian | Prepare return facts for one scope and reference |
| 8411 | POST `/v1/safety/resume` | guardian | Return after two signatures, a ledger match and a trial |
| 8413 | POST `/v1/intake`, GET `/v1/intake/{requestId}` and POST `/v1/intake/{requestId}/confirm` | outlet front | [Provisional core requests and readback](degraded-service.md) |
| 8411 | GET `/v1/stock/{scope}/{ref}` | named depot client | [Lot balances](logistics.md) without package identifiers |
| 8411 | POST `/v1/parcels/prepare` | named depot client | Bind the order to the packing list and current stock |
| 8411 | POST `/v1/parcels/check` | inspector | Check the proposed shipment against current facts |
| 8412 | POST `/v1/parcels/attestations` | receipt_reader | Attest to original units for this shipment |
| 8411 | POST `/v1/parcels/dispatch` | named depot client | Commit a witnessed and approved order once |
| 8412 | POST `/v1/parcels/scans` | courier or recipient | Record pickup or subsequent delivery with the matching role |
| 8412 | GET `/v1/parcels/scans/{tracking}/{stage}` | receipt_reader | Retrieve signed observed packing list digest |
| 8411 | POST `/v1/parcels/reconcile` | registrar | Transfer verified evidence and record custody status |
| 8412 | POST `/v1/delivery/observations` | accounting | Append one [cumulative observation](delivery.md#from-a-commit-to-confirmed-receipt) |
| 8412 | GET `/v1/delivery/receipts/{dispatchId}` | receipt_reader | Sign the latest observed set digest and metadata |
| 8411 | POST `/v1/delivery/confirm` | registrar | Relay witnessed progress without granting a new distribution |
| 8411 | POST `/v1/delivery/status` | inspector | Look up the dispatch ID and status by scope and request ID |
| 8411 | POST `/v1/delivery/sources` or `/v1/delivery/withdrawals` | registrar | Carry an owner-signed [source revision or scope withdrawal](delivery.md) |
| 8411 | POST `/v1/delivery/prepare` | named client | Bind an exact selection and version to a sensitive job |
| 8411 | POST `/v1/delivery/check` | inspector | Recompute a proposed selection |
| 8412 | POST `/v1/delivery-attestations` | receipt_reader | Witness the signed intent's original unit count |
| 8411 | POST `/v1/delivery/commit` | named client | Check both approvals and witness, then debit selected volume once |
| 8411 | POST `/v1/reservations/prepare` | named client | Prepare a [time-limited capacity claim](reservations.md) for an exact sensitive operation |
| 8411 | POST `/v1/reservations/check` | inspector | Recompute the draft from local facts without booking it |
| 8411 | POST `/v1/reservations` | named client | Book after two signatures and an independent receipt match |
| 8412 | POST `/v1/reservation-attestations` | receipt_reader | Confirm the original receipt for the exact capacity claim |
| 8411 | POST `/v1/confirmations` | client | Check an exact prior core request without creating it |
| 8411 | POST `/v1/operations` | client | Commit or replay the original result |
| 8411 | POST `/v1/clients` | registrar | Register a client with principal, scope, SHA-256 digest and expiry in epoch milliseconds |
| 8411 | GET `/v1/clients/{principal}` | registrar | Inspect expiry, scope and revocation |
| 8411 | POST `/v1/clients/{principal}/revoke` | registrar | Revoke a client with an empty JSON object |
| 8410 | GET `/v1/assets` | observer, owner or security | Read dependencies, [service objectives](resilience.md), local usage and active holds |
| 8411 | GET `/v1/journal?after=0` | journal | Up to 100 records in ascending order |
| 8411 | GET `/v1/records/{scope}/{ref}` | executor | Expected amount or count |
| 8411 | POST `/v1/holds` | executor | Set an incident-specific hold with an immutable `ref` |
| 8411 | GET `/v1/holds/{id}` | executor | Read local state and remaining hold count |
| 8411 | POST `/v1/review-checks` | inspector | Check proposed review facts against the current hold, generation and local impact. Returns `{matched:true,id}` without authorizing a trial |
| 8411 | POST `/v1/trials` | executor | Rollback-only operation and denial probe |
| 8411 | POST `/v1/releases` | release | Retire one tried hold ID |
| 8411 | GET `/v1/budgets/{scope}` | executor | Read rolling and cumulative usage, outstanding reservations and ceilings |
| 8411 | GET `/v1/observations/{scope}` | analyst | Numeric aggregates from two adjacent windows, without identifiers or free text |
| 8411 | POST `/v1/proposals` | proposer | Request a [temporary rolling limit](autonomy.md) with UUID `id`, `scope`, `request` set to `tighten`, epoch milliseconds `observedAt` and numeric `observation` |
| 8412 | POST `/v1/attestations` | receipt_reader | Sign the receipt match for the exact review. [Required for trials](witness.md) |
| 8412 | POST `/v1/receipts` | accounting | Commit the counterparty observation |
| 8412 | GET `/v1/records/{scope}/{ref}` | receipt_reader | Observed amount or count |
| 8412 | POST `/v1/adjustments` | accounting | Append a financial correction to an existing receipt |
| 8412 | GET `/v1/adjustments/{ticket}` | receipt_reader | Read the original amount, correction and case binding |
| 8410 | POST `/v1/integrations/wazuh` | wazuh | Validate the source and gateway reference before accepting the event |
| 8410 | POST `/v1/logs` | otel | Validate a single OTLP/HTTP JSON record and return 200 after durable intake |
| 8410 | POST `/v1/alerts` | detector | Return 202 after durable acceptance |
| 8410 | GET `/v1/incidents` | observer, security or owner | Latest 100 incidents |
| 8410 | GET `/v1/incidents/{id}` | observer, security or owner | Current snapshot, input and last 200 events |
| 8410 | POST `/v1/incidents/{id}/approvals` | security or owner | Compare version and record role |
| 8410 | POST `/v1/incidents/{id}/rechecks` | security | Start a new evidence check with prior approvals cleared |
| 8410 | GET `/metrics` | observer | Incident gauges and history counters |

Inventory entries contain static `objective` values and a separate observed `budget`. The top-level `restrictions` object counts scopes with active holds, manual takeover and temporary limits. It is null if a single scope is unavailable. The inventory omits session and proposal IDs. See [interpretation and polling](operations.md).

## Input shapes

The [registry and validators](../src/contracts.ts) are authoritative. Scope names are case-sensitive. Request and reference keys use ASCII letters, digits, underscores or hyphens, start with a letter or digit, and contain at most 80 characters. An incident ID is a UUID.

| Profile | Registered scopes | Core action | Restricted action | Unit | Rule |
| --- | --- | --- | --- | --- | --- |
| Retail | store-A17, store-B03 | checkout | export_members | cents | 120101 |
| Payments | merchant-M21, merchant-M42 | collect | batch_refund | cents | 120102 |
| Social | account-U08, account-U91 | publish | broadcast | recipients | 120103 |
| Bank | desk-F06, desk-F11 | statement | export_report | external copies | 120104 |

One JSON object per request. The following examples show a core record, a sensitive job for that reference and a separately posted receipt.

```json
{"scope":"store-A17","ref":"sale-17","requestId":"sale-17-a","action":"checkout","units":8640}
```

```json
{"scope":"store-A17","ref":"sale-17","requestId":"export-17-a","action":"export_members"}
```

```json
{"scope":"store-A17","ref":"sale-17","units":8640}
```

The journal detector sends the following normalized envelope to `/v1/alerts`. The prefixes `wz-` and `ot-` are reserved for the [Wazuh and OpenTelemetry routes](telemetry.md).

```json
{"id":"journal-14","rule":{"id":"120101","level":12},"data":{"scope":"store-A17","ref":"sale-17","action":"export_members"}}
```

The allowed rule depends on the registered scope. Accepted levels are 12–16. A scope cannot be a wildcard. A matching event ID can be replayed safely. The detector is a trusted input source and must ensure references are meaningful.

An approval takes `{version,proof}`. The role comes from the token. The proof signs the current review as that role. Incident lists, detail and history snapshots and vote responses omit raw signatures. A new hold takes `{id,scope,action,ref}`. The `target` in a trial or release contains `{id,scope,action}`. A trial takes `{target,ref,approval,witness}` and a release takes `{target,ref,approval}`. Approval contains the exact review and both signatures. The release credential is separate. See [review semantics](reviews.md) and [local limits](local-limits.md).

## Interpreting failure

| Status | Meaning |
| --- | --- |
| 400 | Payload or host invalid |
| 401 or 403 | Missing or insufficient role token |
| 404 | Unknown incident, hold or record |
| 409 | Conflicting replay, stale review, unavailable transition or invalid reference |
| 422 | Policy, time, business reference or evidence binding rejected |
| 423 | A manual takeover, scoped hold or temporary, single, rolling or cumulative limit prevented a new action |
| 429 | The outlet's pending unit or request ceiling was reached |
| 503 | Intake or recheck could not verify a required record with a peer |

A response with `replayed: true` returns an earlier result. It provides no authorization for another job. A timeout is inconclusive. Reconcile the original operation or request ID before acting again.
