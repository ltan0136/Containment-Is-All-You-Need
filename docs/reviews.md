# Correlation and signed recovery

A signal is deduplicated by its normalized ID. Distinct valid signals for the same scope, reference and action attach to one open case, even across intake sources. The transaction retains each normalized event and source separately. Detail includes the latest 100 signals and the snapshot contains the total. Other references retain independent holds. A replay after closure returns the original ID. A new signal after a committed release opens a new case. A conflicting ID is rejected.

New evidence before commitment invalidates open votes and prompts a fresh check. A conflict remains blocked. A continuing stream can delay recovery indefinitely. The 50-signal fixture measures one eventual review after arrivals stop, with 50 retained observations. It does not promise two votes during unlimited churn.

## What the two reviewers attest

Inspect the incident, the witness receipt and the actual scope totals independently before voting. The deadline, review revision, case, scope, reference, sensitive action, signal count, matched units, correction ticket, cumulative job count and gross business impact are bound to both signatures. A transport version advances with every vote. The signed review revision stays the same for both reviewers.

| Action | Witness comparison | Additional total each reviewer must confirm |
| --- | --- | --- |
| Member export | Checkout amount with any eligible financial correction | Member rows exported in this scope |
| Batch refund | Collected cents against adjusted settlement | Gross attempted business effect in committed refund cents |
| Broadcast | Recipient count, no adjustment | Total committed deliveries in recipients |
| Report export | External copy count, no adjustment | Total committed external copies |

For the local CLI use `npm run operator -- inspect ID`, then `npm run operator -- security ID VERSION EXPOSURE`. Refresh and repeat with `owner` and the current version. The synthetic example prints both commands. Reject discrepancies instead of blindly copying a number. The review attests awareness of volume. The system has no evidence of actual recipients, lawful consent, deletion of delivered records or financial reversal. Each requires a domain integration.

The CLI uses [Node Ed25519 signing and verification](https://nodejs.org/docs/latest-v24.x/api/crypto.html) over the schema-ordered, role-bound statement in [review.ts](../src/review.ts). The controller checks the vote and OPA eligibility. The gateway checks a fresh [independent ledger confirmation](witness.md), both signatures, local anchor, hold, expiry and its own usage totals before running the rollback-only trial. It persists the exact signed decision with a successful trial. Release delivery must match that decision, including on retry. Delivery can finish after expiry following a durable commitment. The gateway cannot independently observe later evidence at the controller. A compromised control plane can withhold data, delay delivery or reuse an already authorized trial for its original case.

## Upgrade

Stop all processes and back up the complete state directory including keys. Control schema v2 backfills original signals and preserves existing case IDs. Gateway v3 creates a separate signed trial table. Unsigned pending approvals must be reviewed again. A legacy release already observed as retired closes by readback. A pending unsigned release with an active hold goes through fresh review. Existing parallel holds are never silently merged or retired during migration.

The parent creates local reviewer files under the private state directory. Only public keys are passed to services. Protect backups, use the same enrollment on restart and do not treat a shared account as real key isolation. A late response or a stale snapshot cannot override a newer control version.
