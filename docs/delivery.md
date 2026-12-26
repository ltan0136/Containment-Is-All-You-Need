# Verified report delivery and social distribution

Use these controls to ask whether a particular version may go to a particular group. A count alone cannot answer that question. The original eight-scope experiment continues to measure aggregate exposure. Its default scopes keep their original rules.

## Run the checks

```sh
node --test tests/delivery.test.ts
```

This starts temporary gateways and ledgers, uses simulated reviewers and closes the fixtures. The [fixture client](../tools/lab-delivery.ts) can reach every local role for the test. Do not give a business client this authority. The [contracts](../src/delivery-proof.ts) define the wire formats.

For a separate local lab, stop all processes and preserve a complete backup before opening any prior state. Gateway schema v10 adds enrollment, current source documents, withdrawals and distribution receipts. Start on a fresh state directory to experiment with enrollment.

```sh
npm start -- --delivery desk-F06 --delivery account-U08
```

Each listed desk or account **stays enrolled after restart**, even when the flag is omitted. There is no downgrade route. Read `deliveryRequired` from the gateway budget response. Enroll only the scopes you intend to exercise. Existing examples that use aggregate risk writes cannot issue those writes in an enrolled scope. Earlier entries still count against local limits. Use the matching pre-upgrade binaries and backup for isolated rollback tests.

## Reproduce the comparison

Run `npm run delivery-drill` in a clean checkout. Both arms use the same references, amounts, ordered operations per scope and interruption sequence. The aggregate gateway receives the numeric job only. The enrolled gateway also receives version and audience evidence. The exercise stops the controller, records partial responses, restarts the gateway and ledger and accepts a core request in each scope during ledger loss. It checks request IDs and debits directly in SQLite and compares stopped state to the independent ledger.

| Scope | Disputed job blocked by enrollment | Receipt for the first legitimate job | Follow-up job |
| --- | --- | --- | --- |
| desk-F06 | Superseded report | Exact | Confirmed |
| desk-F11 | Equal-size recipient substitution | Different final set | Held |
| account-U08 | Withdrawn permission | Exact | Confirmed |
| account-U91 | Edited payload | Short final count | Held |

Each arm commits five core requests per scope. The aggregate gateway also commits four disputed jobs and eight normal jobs. The verified arm rejects four disputed jobs representing four report copies and four social recipients. Of the eight normal jobs, six commit, four are confirmed, two remain in conflict and two later jobs are withheld. No exposure is deducted when a receipt conflicts. The aggregate arm has no receipt check. Its commits cannot be counted as confirmed deliveries. These hand-picked events are a functional test and do not estimate incident rates.

## Business rules

| Invariant | Bank report desk | Social account |
| --- | --- | --- |
| Core | Issue a statement, including one with zero external copies | Publish a post with its audience ceiling |
| Source | Approved report digest, version and eligible recipients | Approved post digest, version and eligible subscribers |
| Selection | Exact nonempty list, with quantity equal to its length, up to five copies | A nonempty subset of at most 100 currently authorized recipients |
| Withdrawal | Exclude the handle from this desk | Exclude the handle from every campaign in this account |
| Exposure | Charge one copy per selected recipient | Charge the selected audience, including when smaller than the original ceiling |

Each existing core reference permits at most one distribution. Use a new core reference for a distinct edition or campaign. A prior sensitive operation, including one before enrollment, prevents another distribution for that reference. A zero-copy statement cannot acquire external recipients. A protected scope rejects aggregate risk writes on `/v1/operations`, including bootstrap and reserved requests. The same route continues to process core work. The rollback-only trial tests the local write path with no committed dispatch.

## Who supplies which facts

1. A business client creates a core anchor. An independent accounting writer posts its original units. No amount correction is available for either profile.
2. The business owner signs a source with scope, reference, next revision starting at 1, a SHA-256 digest of a short `SYNTH-` fixture label, an ordered list of distinct opaque handles and an absolute expiry no more than ten minutes ahead. The registrar transports that statement. A replacement invalidates all uncommitted approvals for the prior revision. An empty list closes the reference to outbound work.
3. The owner can separately withdraw a handle across a whole scope. This is permanent for that synthetic handle and still works during a hold or manual takeover. The local gateway can enforce a withdrawal only after receiving it. Source updates cannot add back a withdrawn handle. Publication and withdrawal are trusted business inputs. They cannot establish real consent.
4. An unexpired [named client](operations.md) prepares a job and selection. The gateway constructs a short-lived intent that binds the client, core quantity, request, exact subset digest and size, content digest and revision, deadline, takeover generation and historical hold count. Check the selection against the draft and have an inspector independently recompute it. The client grant must outlive the intent. A draft lasts at most one minute and cannot outlive its source.
5. Security and the business owner each sign the exact intent. The [ledger](witness.md) signs a distinct statement for those same facts only after matching the core quantity. It sees digests, not recipient lists. This proof attests to the recorded units. It does not establish permission, actual delivery or consent.
6. The named client submits the signed envelope with a ledger proof younger than 15 seconds. Under one SQLite lock the gateway rechecks authority, source, withdrawals, manual mode, holds and quotas before writing the effect and its receipt. An identical retry by the same active client returns the original sequence. Another envelope with the same request ID fails. Reservations still require their own signatures. A social reservation conservatively protects the original audience size, then releases unused room on successful commit.

A commit models an irreversible local disclosure decision. No report, account, post or message leaves the lab. The gateway stores opaque handles in its restricted source and withdrawal tables. It stores the intent and envelope digest with the effect. It keeps the actual payload and selected handles out of the journal, delivery receipt and access log. Treat the full state as sensitive. The local host, directory, signer custody, trusted time and ledger remain dependencies. Rejecting a later request cannot recall an earlier disclosure.

## From a commit to confirmed receipt

A committed decision counts its full exposure immediately. It also creates a unique dispatch ID with state **awaiting**. Gateway schema v11 assigns this state to existing v10 delivery records as well. Inspectors can look up the ID after a lost response or an upgrade using the original scope and request ID. The ledger adds an immutable observation history in schema v4. Back up all services together before starting the new version.

```mermaid
stateDiagram-v2
    [*] --> Awaiting: debit once
    Awaiting --> Partial: nonfinal report
    Partial --> Partial: additional recipients
    Partial --> Confirmed: exact final receipt
    Awaiting --> Confirmed: exact final receipt
    Partial --> Conflict: discrepancy
    Awaiting --> Conflict: discrepancy
```

1. An independent accounting writer reports what its synthetic recipient system actually saw. Send cumulative snapshots using the dispatch ID, scope, reference, request ID, observed content digest and revision, sorted distinct recipient handles, step number starting at 1 and a final flag. Steps are contiguous. Unfinished steps must add recipients. An identical retry returns the existing step. The ledger rejects subtraction, retroactive changes and additions after finalization.
2. The ledger reader obtains a signed summary of the latest observation. It carries the count and digest of the observed set. Individual handles remain in the ledger. The registrar can relay this signed summary to the gateway. Neither an incident approval nor a booking signature substitutes for it.
3. The gateway verifies the enrolled witness signature, matches the dispatch and compares reference, request, content and audience. It accepts forward progress even if an earlier snapshot was lost in transit. The same proof is harmless to retry. An older step cannot replace a later step. A partial snapshot can establish a reported count only. The final audience must match exactly. A confirmed result cannot be replaced.

A pending, partial or conflicting receipt prevents **new distributions in that scope**, including those prepared earlier. Core operations, release checks and other scopes continue. A wrong amount, changed content or equal-size substitution at finalization is an unresolved discrepancy. There is no automatic write-off. A matching receipt removes only this dependency and cannot retire a hold, undo takeover or refund exposure. A lost or withheld receipt costs throughput. An unavailable or dishonest accounting writer remains a trust dependency. Keeping all synthetic status checks local avoids sending or fetching any real message.

![Four enrolled scopes on the synthetic console, with one partial report, one pending report, a final match and a mismatch](tour/delivery.png)

The synthetic example has no open controller incidents. Its gateway still blocks three scopes on delivery evidence. The collapsed inventory summary distinguishes outstanding receipts from final mismatches.

Use the console or the gateway budget response for counts only. The [offline doctor](doctor.md) compares signed receipt state with the exact ledger snapshot on a stopped copy. It does not submit missing acknowledgements. The [counterparty fixture](../tools/lab-receipt.ts) models transport across separate roles for the exercise. Test with `node --test tests/delivery-receipt.test.ts`.
