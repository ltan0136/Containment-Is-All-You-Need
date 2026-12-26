# Provisional service when a gateway is unavailable

The independent outlet accepts a bounded set of **core intents** into its own SQLite database. A successful intake response means the outlet saved a request. It does not mean a checkout, collection, publication, statement or warehouse receipt was completed. A trusted gateway journal remains the sole commit point. No external fulfillment is performed.

The original synchronous sale and export APIs still report uncertainty on gateway loss. Use the separate intake endpoint only when the caller explicitly accepts deferred completion. Never create a new ID after a lost acknowledgement.

## Outlet API

Use the front credential at the outlet. The default Compose shop binds to `store-A17`. A different outlet can set `outletScope` in its own deployment config and must receive a separate named gateway client restricted to that same scope. Each database binds to exactly one scope. The original retail routes remain available only for the default shop.

- `POST /v1/intake` accepts exactly `{"requestId":"sale-27","ref":"order-27","units":1900}`. The deployed scope determines the core operation. A new request receives 202 and a pending state without a gateway sequence. Equivalent retries return 202 while pending, 200 when committed and 409 when review is required. Conflicting IDs, references or synchronous receipts return 409. A full queue returns 429.
- `GET /v1/intake/{requestId}` returns the current state. A committed record contains a gateway sequence. A review record stops automated delivery. Read the state even when a replay returns HTTP 200.
- `POST /v1/intake/{requestId}/confirm` with `{}` checks a review item against the gateway. Gateway `POST /v1/confirmations` requires the original core action, credential scope, request ID, reference and units. It only reads. An absent or different journal row cannot settle a local order.

| Core operation | Single maximum | Total pending maximum | Unit |
| --- | ---: | ---: | --- |
| Checkout | 100,000 | 1,000,000 | cents |
| Collection | 100,000 | 1,000,000 | cents |
| Publication | 100 | 1,000 | recipients |
| Statement | 5 | 50 | external copies |
| [Warehouse receipt](logistics.md) | 100 | 1,000 | parcels |

These example lab ceilings are independent of sensitive-operation budgets. No more than 100 requests can be pending at an outlet. The outlet does not accept requested actions or scope changes. Unknown delivery outcomes retry with the original payload and ID, at most eight at a time, with a delay increasing from 500 ms to 30 seconds. It stops starting deliveries after five minutes. An in-flight write may still finish. Denials, malformed acknowledgements, local receipt conflicts and expired items require review. Review records are retained, with no automatic redelivery. A local acknowledgement cannot override a revoked gateway identity.

The gateway enforces idempotency. Saving its receipt and marking the local request complete occur in one outlet transaction. A crash between the two databases can leave a request pending after the gateway committed it. A same-key retry reads the original outcome. Back up both databases and keep the scope, credentials and request IDs stable across a restore. Monitor disk space, unresolved review items and clock integrity. There is no storage compactor or guarantee of finality during a partition.

## Reproduction

Run `node --test tests/intake.test.ts tests/shop.test.ts`. The [Compose exercise](compose.md) also stops the controller and gateway, restarts the outlet, verifies that a duplicate remains pending and that no export was accepted offline, restores the gateway and checks the original receipt. Existing holds still apply. Outlet schema v2 adds the queue and permanently associates prior receipts with the original shop. Schema v3 adds a partial index for [reading backlog age](status.md) without scanning completed orders. Stop and retain a matched backup before upgrading.
