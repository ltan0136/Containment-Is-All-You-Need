# Recover a stopped lab into an isolated copy

Run `npm run --silent restore-drill`. No arguments, external directories, production endpoints or existing enrollment are accepted. The drill creates two generations of synthetic local state, waits through a real 15-second quota window, interrupts the processes and starts a new four-process stack from the verified second copy. The detector can log a peer retry on stderr during the planned outage. The JSON result goes to stdout. Failed assertions return a nonzero exit code.

## Why two generations matter

An older set of databases can pass every [offline consistency check](doctor.md). In this drill the older state has a valid hold and one window of usage. The later state also has a manual takeover, a full cumulative limit and an undelivered detector event. Returning to the first would lose those facts.

The parent process records the exact file set, SHA-256 digests and aggregate inspection separately from the archive. It copies only known databases, associated WAL files and this lab's synthetic credentials into a new private temporary directory. It excludes SQLite shared-memory indexes and arbitrary neighboring files. Before starting services it checks the file list, copied bytes and inspection result. Only the fresh working copy receives normal service writes. The original and archive are rechecked after the exercise. The drill prints counts and outcomes without credentials, digests, business references or raw approvals.

The negative controls present a complete older archive, a missing gateway WAL, a gateway WAL from the older generation and a modified ledger file. The verifier must reject all four before booting any service. A separate test also checks changed key material, unexpected archive entries and independent copies.

## What the restored services must do

| Scope | Before interruption | Required result after restore |
| --- | --- | --- |
| Store A17 | One reviewer has voted, a second signature is in transit and a prior trial exists. Security takes over while central control is unavailable. | A checkout succeeds. Direct release fails in manual mode and again after handback. The controller can still record the delayed signature, but the gateway rejects the prior generation at trial. A fresh review and both signatures must precede a new export. |
| Store B03 | Eight exports across two windows consume 400 member rows. | Exact replay returns the original sequence. A changed quantity with the same ID returns 409. One more row under a new ID returns 423 under the cumulative limit. |
| Merchant M21 | A batch refund of 3,775 cents and an independent receipt are present. | Replay retains one committed refund. A changed receipt is rejected. |
| Social account U08 | The detector commits a group-message alert while the controller is unavailable. | The outbox clears after acknowledgement, one incident appears and the account remains restricted. |
| Bank desk F06 | The business expected zero external copies and the ledger reported one. | The same unresolved discrepancy blocks external distribution. A new statement is still available. |

There must be exactly three new business effects in the restored gateway, one checkout, one statement and one reviewed export. The reported elapsed time starts with copying the accepted archive and ends at the second shutdown. It excludes fixture preparation, the rolling-window wait and negative controls. Treat it as a local observation.

## Limits

The source is quiescent. The parent, file system, current checkpoint, runtime and signing roles are trusted. A single synthetic harness owns the exercise keys. The check cannot distinguish a rollback of the checkpoint together with the archive. It provides no live backup coordination, off-site durability, host attestation, split-key custody or recovery-time commitment. An independent operator would need a separately protected checkpoint and a coordinated snapshot across services. A discrepancy remains a business decision for authorized reviewers. The exercise supplies no command to replace an existing deployment.
