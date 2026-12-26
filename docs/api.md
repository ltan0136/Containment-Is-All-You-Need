# Local HTTP contracts

The supported loopback host is `127.0.0.1`. Each protected request supplies `Authorization: Bearer <role-token>`. JSON request bodies are limited to 16 KiB. All three HTTP services expose `GET /healthz` for process liveness. No role token is needed for that check. Process liveness says nothing about the health of the other services.

The launcher creates `.guard/tokens.json`, readable by the local account. Use `npm run operator -- viewer` to access the console. Avoid printing or committing the full file. The operator CLI uses separate tokens for reviewer roles.

## Routes

| Port | Method and path | Capability | Result |
| --- | --- | --- | --- |
| 8411 | POST `/v1/operations` | client | Commit or replay the original result |
| 8411 | GET `/v1/journal?after=0` | journal | Up to 100 records in ascending order |
| 8411 | GET `/v1/records/{scope}/{ref}` | executor | Expected amount or count |
| 8411 | POST `/v1/holds` | executor | Set an incident-specific hold |
| 8411 | GET `/v1/holds/{id}` | executor | Read local state and remaining hold count |
| 8411 | POST `/v1/trials` | executor | Rollback-only operation and denial probe |
| 8411 | POST `/v1/releases` | executor | Retire one hold ID |
| 8412 | POST `/v1/receipts` | accounting | Commit the counterparty observation |
| 8412 | GET `/v1/records/{scope}/{ref}` | receipt_reader | Observed amount or count |
| 8410 | POST `/v1/alerts` | detector | Return 202 after durable acceptance |
| 8410 | GET `/v1/incidents` | observer, security or owner | Latest 100 incidents |
| 8410 | GET `/v1/incidents/{id}` | observer, security or owner | Current snapshot, input and last 200 events |
| 8410 | POST `/v1/incidents/{id}/approvals` | security or owner | Compare version and record role |
| 8410 | GET `/metrics` | observer | Incident gauges and history counters |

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

The detector produces a small normalized envelope inspired by security alert records. An upstream connector would need to validate its own source and translate into this format. Raw Wazuh or OTLP messages are not accepted directly.

```json
{"id":"journal-14","rule":{"id":"120101","level":12},"data":{"scope":"store-A17","ref":"sale-17","action":"export_members"}}
```

The allowed rule depends on the registered scope. Accepted levels are 12–16. A scope cannot be a wildcard. A matching event ID can be replayed safely. The detector is a trusted input source and must ensure references are meaningful.

The review body contains only the version displayed by the controller, for example `{"version":3}`. The role is derived from the token. A hold and a release take `{id,scope,action}` as their target. A trial takes `{target,ref}`. Those three endpoints are internal executor interfaces, used by the controller.

## Interpreting failure

| Status | Meaning |
| --- | --- |
| 400 | Payload or host invalid |
| 401 or 403 | Missing or insufficient role token |
| 404 | Unknown incident, hold or record |
| 409 | Conflicting replay, stale review, unavailable transition or invalid reference |
| 422 | Signal shape accepted but containment policy denied |
| 423 | A local restriction prevented a new sensitive job |

A response with `replayed: true` returns an earlier result. It provides no authorization for another job. A timeout is inconclusive. Reconcile the original operation or request ID before acting again.
