# Security and trust model

Containment Is All You Need is an experimental, single-host lab for synthetic business operations. Run it on a development machine with an unprivileged account. It listens on IPv4 loopback. Keep it off public networks. Use fictitious data only.

## Report a problem

The optional [Compose profile](docs/compose.md) listens inside an internal Docker bridge. It publishes no ports. It requires a trusted host and private network. The shop gets one scoped upstream credential. The synthetic driver has broad business, accounting and client registration authority for verification only. Separate one-shot review containers receive one role key each. The driver has neither key. A host or Docker administrator still controls all of them.

Prefer the repository's private vulnerability reporting channel if enabled. Otherwise ask the maintainer for a private contact in a public issue without posting sensitive details. Include the revision, observed invariant violation and a minimal synthetic reproduction. Do not post local state, bearer tokens, production logs or customer data.

## Trust boundaries

See the [threat model](docs/threat-model.md) for capabilities and acceptance criteria and the [measurement protocol](docs/evaluation.md) for the observed gaps in v0.3.0.

- The gateway owns the journal, [local limits](docs/local-limits.md), trial receipts and holds. The executor can disrupt sensitive operations but cannot retire a hold. The separate release capability requires a matching trial. The controller has both capabilities. A compromised gateway or common account can change outcomes.
- The detector can read the journal and submit alerts. It cannot call the release interface with its issued capabilities. False alerts can still suspend permitted high-risk actions.
- The Wazuh intake token authorizes a dedicated route. The controller checks the enrolled agent and business reference, then discards unrelated fields. The mapping assumes a trusted sender and one manager. It cannot prove that a source report is true.
- The inspector credential can check a proposed impact statement directly at the gateway. Independent reviewers also read the ledger. Protect these credentials from disclosure. The controller holds the executive capability. It brokers approval and reads evidence. The witness ledger has a separate writer and reader. A compromised controller, common OS user, local administrator or multiple colluding parties is outside the demonstrated boundary.
- Role tokens and separate Ed25519 review keys are generated locally. Services receive verification keys, never private signing keys, through IPC. All local processes still run as the same OS account and can access the state directory. [Two signed findings](docs/reviews.md) do not prove independent people or protect against host access. Keep reviewer keys separate in any deployment.
- SQLite history rejects updates and deletes through ordinary SQL triggers. A local operator can change the files or schema. There is no independent tamper-proof log, encryption at rest, identity federation, key rotation or network isolation beyond loopback.
- The runtime manifest catches accidental changes to the policy. It cannot establish provenance of a modified checkout. CI independently rebuilds the Wasm module from source. The release process depends on review of both policy and application changes.

## Failure boundaries

The [continuity reader](docs/status.md) can see aggregate progress and restrictions across scopes, including business volume. Protect its reports. The Compose reader gets a different credential for each service and no database files. The read paths return no request IDs or review material and do not change business or control state. Gateway access auditing still applies. The reader uses fixed local destinations and rejects redirects. It relies on the trusted host, clock, local network and responding services. A compromised source can fabricate a plausible snapshot. Never treat the snapshot as authorization to release, retry or declare recovery.

The [statistical analyst](docs/analysis.md) reads numeric aggregates across registered scopes with a dedicated identity. Its credential cannot read raw journal rows or perform mutations. The service still trusts the local runtime and any installed dependencies. A typed boundary prevents free-text instructions from reaching this model but cannot guarantee truthful measurements or accurate classification.

The [optional agent](docs/autonomy.md) combines that read role with a proposer identity. The gateway independently validates current pressure and bounds the effect to a single opted-in scope for 15 seconds, once per minute. A malicious recommendation under genuine pressure can still deny legitimate sensitive work. No proposal can restrict an essential action, erase a budget, approve a review or retire a hold.

The bootstrap client can operate in the original eight scopes subject to any delivery enrollment. [Depot receiving, stock reads and dispatch](docs/logistics.md) require a named client. Separate ledger credentials record the pickup and delivery of synthetic parcels. A compromised courier or recipient can lie about their own stage or prevent progress. The witness authenticates those records and cannot verify physical custody. A missing report can leave up to 40 staged or in-transit parcels at each depot. Use [named, expiring credentials](docs/operations.md) for scoped callers. The registrar is trusted to issue and revoke clients, with no authority to release a hold. Access logs are local response records and can have crash gaps.

[Enrolled bank and social scopes](docs/delivery.md) persist owner-approved source revisions and withdrawn recipient handles. The owner is trusted to maintain an accurate directory. Delayed or missing withdrawals can leave stale permission. The registrar transports these messages and both reviewers approve an exact delivery. A slow or unavailable counterparty can stall additional distributions in the same scope. The independent writer and witness remain responsible for honest cumulative observations. A signed final match cannot prove that an external person received the intended content. The lab has no external mail or social integration. Protect its private directory and opaque identifiers.

The [offline outcome report](docs/outcomes.md) accepts synthetic, detached evidence. It never authenticates a batch, authorizes a retry, changes a balance or releases a hold. Use each drill export separately. Even the minimized counts and correlations can be sensitive. Keep live identifiers, credentials and raw telemetry out of the input.

The [business comparison](docs/business-comparison.md) accepts only built-in workloads. Its partial refunds and reservation decisions exist in a disposable in-memory simulation. A positive measurement cannot authorize a refund, a distribution or a live policy change. CI compares both offline commands with runs under restricted Node file permissions.

[Independent ledger confirmation](docs/witness.md) is required before a new gateway trial. Reviewers, the ledger and local deployment must protect distinct signing keys. The ledger signature confirms a receipt match. A dishonest, enrolled ledger remains a trust dependency.

The [direct takeover channel](docs/takeover.md) can freeze sensitive requests during controller loss. The signed local order has no time-based release. Changing generations invalidates stale incident authorizations. Returning control requires an operator decision about the state of the controller that software here cannot establish on its own.

[Site reporting](docs/federation.md) uses distinct signing keys on loopback. A report attests to a peer’s claim and cannot prove that the peer is honest. The watcher applies a two-report policy. Its local proposer credential remains subject to independent gateway checks even if the watcher is compromised. No site receives another gateway’s credentials.

The [outlet queue](docs/degraded-service.md) persists provisional core requests under separate limits. A 202 response cannot justify settlement or fulfillment. Protect the local queue as sensitive data and check ambiguous outcomes against the authoritative journal before acting.

Existing holds persist if the controller fails. New detections may wait in the detector outbox. There is a window before a new hold is applied. The demo deliberately executes three synthetic jobs before detection. The exercise does not prevent earlier disclosure or reverse a transfer.

There is one process per service, no multi-host agreement protocol, no automated resolution of conflicting evidence and no backup service. The immutable ledger models one authoritative observation per reference. Conflicting replacements are rejected. The caller must escalate rejected submissions separately. An accounting writer can append a financial correction. The ledger authenticates the role and binds the ticket to the original receipt. It cannot independently verify that a real correction happened. A security recheck and two fresh approvals are still required. Delivery counts cannot be adjusted.

Never commit `.guard/`, `local-data/` or raw security events. Do not forward the service ports. If local tokens are exposed, stop the stack, rotate the local tokens while stopped, and inspect the preserved incident records. Do not delete incident databases to clear a restriction.
