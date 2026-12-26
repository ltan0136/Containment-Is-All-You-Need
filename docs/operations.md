# Operating the local stack

## Clients and immediate revocation

The existing lab client is a privileged bootstrap identity for examples. Keep it private. A separate registrar may enroll a named **business client only** in one registered scope for 1 to 86,400 seconds. The named client cannot read the journal, issue a hold, vote, enroll other identities or change its scope. Start the stack first.

```sh
npm run operator -- grant-client till-17 store-A17 3600
npm run operator -- assets
npm run operator -- revoke-client till-17
```

The first command writes a new random credential to a private file under the state directory using exclusive creation. Distribute only that file to its intended local caller. The gateway stores its digest. Access expires on the gateway clock. Registration is unique by name and digest, including after expiry or revocation. A replacement needs a new name. Revocation is idempotent, applies to subsequent requests and survives restart. It does not undo prior writes. A network timeout leaves enrollment uncertain. The registrar can inspect the named grant before issuing any replacement. Never commit secret files.

## Service dependencies

The asset inventory lists all registered scopes, protected core paths, sensitive actions and exposure units. It samples gateway budgets and active hold counts and probes witness liveness. A failed gateway read reports unknown usage. A missing witness blocks new evidence checks while core traffic can continue. Stale observations cannot authorize a write. The detector has no HTTP port and is listed only as a dependency. For an unavailable controller use the direct gateway budget command.

The Chinese console groups the eight scopes under **营业目标与当前限制**. Incident refresh runs every two seconds. Inventory sampling runs on connection, expansion and approximately every ten seconds. The core figures are [acceptance targets](resilience.md). The usage figures show committed sensitive jobs and units against the applicable window and cumulative ceilings. The temporary ceiling is shown while active. One scope may have both a manual takeover and an active hold.

A partial inventory reports `restrictions: null`. Each missing or inconsistent budget is `null` with `gatewayReadable: false`. Never infer zero usage or a retired hold from a missing read. Loss of the controller marks existing incident information stale and clears current scope measurements. Sign-out clears the page without requiring a live server. Use the [direct channel](takeover.md) for independent control during an outage.

## Audit

Stop the local processes, then run `npm run audit:local`. This opens each HTTP service database read-only, runs a SQLite quick check and groups access events by actor, method, route template and status. It emits neither secrets nor payloads. Inspect the incident history for decisions and normalized evidence. Check the business journal for effects. Do not infer a commit solely from an access log.

Gateway v4, controller v3 and ledger v3 add append-only access tables transactionally on startup. Gateway v4 also stores named clients. Back up all state before upgrading. The tables record responses on registered API and metrics routes, except successful journal polling. Failed authentication is recorded as unverified. The access hook runs after response transmission. A process crash, storage error, unmatched path or transport failure may leave a gap. The event history and gateway journal remain the primary records. A host administrator could modify these databases. Operators must plan retention and independent archival before sustained deployment.
