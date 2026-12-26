# Independent confirmation before recovery

A healthy address, a matching number and two original review signatures can still leave the gateway relying on a controller's account of the ledger. This version requires a separate confirmation issued by the enrolled ledger. The witness makes one assertion. The referenced original receipt plus the exact eligible correction matches the units in the review at the time of signing.

1. The controller anchors each new hold to its original business reference. It still checks the gateway and ledger records and obtains two role-bound approvals for the proposed recovery.
2. Immediately before a trial the controller submits the full review to `POST /v1/attestations` on the ledger. The ledger validates the deadline, the original receipt and, if present, the adjustment ticket, incident, scope, reference, original units and delta. The read capability cannot create or change a receipt.
3. The ledger signs the structured review and issue time in a separate context with its own Ed25519 key. The controller and gateway each verify this proof. The gateway rejects future proofs and proofs aged 15 seconds or more. If the issuer is up to 25 milliseconds ahead, verifiers can briefly wait for their own clocks to reach issuance. They still reject any future timestamp. The original approval deadline also applies. Network I/O stays outside the gateway transaction.
4. The gateway checks the held reference, local impact and two reviewer signatures. A successful rollback-only trial stores both the exact approval and the independent proof. Redelivery of that committed case follows the [existing recovery rules](reviews.md). A new restriction remains independent.

A failed witness check triggers a trial conflict with `trialFailure` set to `unverified_witness`. After restoring the pinned peer, security may request a recheck. Two fresh approvals are required. If the peer is simply unavailable the system waits under the existing hold. [The live peer test](../tests/witness.test.ts) runs two real ledger processes, matches their responses and verifies that a foreign enrollment cannot enable recovery.

## Trust and migration

Back up the entire state and enrollments while stopped. Re-run provisioning before restarting Compose. Gateway schema v7 adds the held reference and ledger evidence. Include `ref` in new hold requests. An older active hold without a recorded reference is bound by the first successful independently witnessed review. A previously recorded trial lacking a witness cannot newly retire a hold. Security can request a fresh review after that conflict. Already retired holds remain retired.

Local development keeps `witness.pem` in the same private directory as other credentials. Only the ledger container receives a read-only mount containing the witness private file. Existing public enrollment drift stops provisioning. Back up and authenticate public keys independently before restoring. First startup pins all three public keys in `enrollment.json`. After that a missing or changed signing key prevents startup. This check cannot protect a replacement of the entire directory. Do not start on an incomplete restore.

This design requires trusted gateway state, distinct key custody and synchronized clocks. A dishonest ledger holding its enrolled key can lie about the receipt it controls. The gateway checks its own anchor independently and requires two human votes. Matching bytes cannot establish the lawfulness of a sale, the disposition of delivered data or the absence of omitted evidence.
