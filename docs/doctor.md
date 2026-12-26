# Offline checks for the local lab

Run `npm run --silent doctor` in the repository after installing dependencies. It checks the Node engine, shows the exact version pin, loads the reviewed OPA module and tests each registered target. For every scope the detector must be able to contain the sensitive action. The same rule must deny a client or a request to contain the core action. The tool checks role coverage and selected service boundaries. It never starts a service or calls a network endpoint.

## Inspect stopped state

1. Stop the local four-process lab and any writer to its directory. Keep its original files together. Use a private OS temp directory outside the lab directory.
2. Run `npm run --silent doctor -- --state .guard`. Use only synthetic, trusted local state created by this checkout. The tool expects the combined local credentials and enrollment. Compose volumes, split-key layouts, outlet queues and older schemas require separate checks.
3. Check `ok` and then read each scope. A healthy inspection can report active holds, manual control, exhausted capacity or undelivered events. These are obligations to preserve during recovery. A lagging detector can legitimately have a cursor below the last journal entry.

The diagnostic reads credentials in place without initializing them. It verifies distinct tokens and checks the private signing keys against the pinned public keys. For each of the four databases it copies the main file and any matching WAL to a fresh temporary directory. It discards that directory after inspection. See [SQLite WAL persistence](https://sqlite.org/wal.html#the_wal_file) for why keeping the pair together matters. SQLite opens only the temporary copies. Inspection uses [integrity and foreign key checks](https://sqlite.org/pragma.html#pragma_integrity_check), expected versions and required tables. The tool rejects linked files, unexpected rollback journals and changes to observed file metadata. The size limits are 512 MiB per database or WAL and 64 KiB per credential file.

The tool recomputes recorded sensitive volumes from the original business operations, checks cumulative ceilings and matches the incident and gateway hold records. A queued incident can still be waiting for its hold. A releasing incident may have reached the gateway before the controller recorded its acknowledgement. Other confirmed incidents must match their saved target and release state. Takeover entries must advance in sequence. Pending detector events must refer to committed operations within its cursor.

| Result | Meaning and next step |
| --- | --- |
| Exit 0, `state: null` | Environment checks only. Use the pinned runtime for reproducible comparisons. |
| Exit 0, `state` populated | Review the counts, takeover generations and pending transitions before a recovery exercise. |
| Exit 1, `invalid_file/*` or `credentials` | Keep the original enrollment intact. Check the complete file set and obtain matching credentials from trusted storage. |
| Exit 1, `schema/*`, `integrity/*` or `database/*` | Check the matching checkout and storage copy. Keep the original files for investigation. |
| Exit 1, other codes | Quiesce writers, retain the source and compare with an independently retained checkpoint. Avoid clearing holds, counters or outboxes to make a check pass. |
| Exit 2 | Use either no arguments or exactly `--state DIRECTORY`. |

The report contains aggregate counts and fixed scope names. It omits business references, file paths, event IDs, signatures and credentials. Keep the report private when operational counts are sensitive.

The checks assume a trusted host, runtime and local files. Metadata checks can catch a moving source but cannot establish a consistent live snapshot. A coherent older set of files can pass. This command cannot certify freshness, attest a compromised host, prove every historical decision or authorize a restart.
