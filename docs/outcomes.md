# Where did the delivery stop?

A local debit can precede a receipt. A signed scan can reach the independent ledger while the gateway is down. This read-only report keeps these facts separate. It works on synthetic batches and has no authority to send, resubmit, credit, release or close anything.

```sh
npm run --silent reconcile
```

The [example](../examples/outcomes.json) includes two confirmed report copies and a disputed campaign for two recipients. At the west depot eight parcels have a manifest conflict. At the east depot both scans agree on six parcels, but the gateway has yet to import them. One repeated observation adds no charge.

## Run a fresh comparison

These Bash pipelines start isolated [distribution](delivery.md) or [warehouse](logistics.md) drills with disposable test identities. The first exports the enrolled distributions at the end of the run. The second exports an earlier checkpoint during the interruption, before the gateway applied the scans. Both exercises also compare the final outcome with their own durable state.

```bash
set -o pipefail
npm run --silent delivery-drill -- --evidence | node tools/reconcile.ts --stdin
npm run --silent logistics-drill -- --evidence | node tools/reconcile.ts --stdin
```

Only the drills open their temporary databases. The [reader](../tools/reconcile.ts) takes either the fixed example or one UTF-8 JSON batch from standard input. It needs no service, database, network access or signing key. An exit code of 0 means the report was produced, even if disputes remain. Invalid batches exit 1 with a fixed diagnostic. Unsupported arguments exit 2.

## Read one scope at a time

| Field | Meaning |
| --- | --- |
| `committed`, `charged` | Unique local writes and their full cost in copies, recipients or parcels. Never add unlike units. |
| `ledger` | One independent finding per write. A missing intent is `unpaired`. No receipt is `missing`. A gap is `incomplete`. A valid intermediate observation is `partial`. Other findings are `conflict` and `matched`. |
| `outcomes.confirmed` | Complete matching evidence and a supported final gateway state. |
| `outcomes.disputed` | A conflicting account or a local dispute. The full batch remains charged. |
| `outcomes.pending` | All other writes, including apparent success without complete supporting evidence. |
| `awaitingImport` | Subset with a complete match and a consistent gateway still waiting for the final update. |
| `unsupportedLocal` | Diagnostic count of local states or retained observations unsupported by the supplied facts. It can overlap other counters. |
| `intentsWithoutCommit` | Expected work with no corresponding local write in this snapshot. |

The three outcomes partition both jobs and charged units. Top-level `orphanReceipts` counts unique observations without an owning write. `duplicates` counts redundant copies by input collection. None of these differences alone establishes that a retry would be safe.

## Evidence boundary

The [schema](../tools/outcomes.ts) requires `schema: 1`, `synthetic: true` and three arrays. One batch holds at most 2,048 intents, 2,048 commits and 4,096 observations, with at least one fact overall. The CLI also limits input to 1 MiB and accepts the drill's JSON encoding with optional whitespace. Unknown fields, duplicate JSON properties and ambiguous records reject the entire batch. The export replaces identifiers and digests with random aliases that preserve equality only within that export. Keep each export separate. Never supply live data or credentials.

- Intents and writes join on scope and request. Reference and size must agree. Each dispatch or tracking key has a single owner. Identical records for the same key and step collapse.
- Reports and campaigns require contiguous cumulative observations and a final match on job, revision, content, count and audience. The gateway retains just the latest proof. Earlier independent observations still matter. An audience digest alone cannot prove membership of each partial set.
- Parcels require both pickup and delivery for the expected manifest. A delivery alone cannot fill a missing pickup.

The projection deliberately omits signatures, addresses, recipient lists and payloads. The reader cannot authenticate the batch, detect a completely omitted transaction or prove real-world receipt. Treat even aggregate counts as sensitive. Use [offline diagnostics](doctor.md) separately to examine a stopped lab's state.
