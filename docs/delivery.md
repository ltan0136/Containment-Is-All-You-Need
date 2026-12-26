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
