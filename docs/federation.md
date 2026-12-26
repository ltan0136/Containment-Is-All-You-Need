# Three-site pressure reporting

Run `npm run federation` to exercise three gateway processes with separate credentials, SQLite files and site key pairs, two reporting processes and a polling client. The exercise uses loopback and starts no central controller. Each gateway still enforces its own business policy. Only the receiving site opts in to [bounded proposals](autonomy.md).

Two registered neighbors may corroborate pressure on the same class of operation. The watcher requests a fresh observation from each in parallel. The signed query binds a random UUID, time and operation class. A reporter checks the requesting key, action and three-second time window before reading the local numeric aggregate. It signs a single boolean bound to that exact request. No order references, site tokens, counts or customer data appear in the report.

The watcher verifies distinct pinned keys, limits each response to 1 KiB, rejects redirects and requires two positive responses within the decision window. It checks local pressure independently. The gateway checks the local sample again and applies the existing opt-in, cooldown, hold and takeover rules. Peers cannot select local targets, write holds, approve release, change budgets or restrict core actions.

| Exercise step | Expected result |
| --- | --- |
| One positive neighbor, one quiet | No proposal |
| Two positive neighbors, local site quiet | No proposal |
| Both neighbors and local pressure agree | One temporary grant. A further 40-row job exceeds the reduced ceiling |
| One neighbor disconnected | No new proposal. Checkout still commits |

The exercise checks 121 committed member rows, two checkouts and exactly one grant in the receiving database. `node --test tests/peers.test.ts` also checks stale signed responses, substituted keys, duplicate identities, wrong action classes and unauthorized readers.

## Standalone processes

For each independently administered instance, prepare an individual private directory and run `npm run peers -- DIR --init`. This creates `site.pem` if missing and prints the public key. Verify the public keys separately. Provision only the corresponding local `analyst.token` in each reporter directory. The watcher also needs the local `proposer.token`. Keep each site's tokens and signing key local. The source gateway ports must be distinct for the single-host experiment.

Store `peers.json` in each directory. Substitute the actual public PEM strings with JSON-escaped newlines. A reporter listening at port 8510 uses the following shape.

```json
{"mode":"report","scope":"store-B03","gateway":8511,"listen":8510,"reader":"WATCHER_PUBLIC_PEM"}
```

A watcher using the default local gateway and two separately enrolled reporters uses this shape.

```json
{"mode":"watch","scope":"store-A17","gateway":8411,"peers":[{"port":8510,"key":"FIRST_PUBLIC_PEM"},{"port":8610,"key":"SECOND_PUBLIC_PEM"}]}
```

Start each process with `npm run peers -- DIR`. For a single watcher cycle add `--once`. A continuously running watcher checks every five seconds. Keep the existing agent off during a measurement so the local grants can be attributed to this path.

## Limits

This is cooperative signaling across independent processes on a single machine. The protocol supplies no replicated log, Byzantine consensus, real-world identity proof or host redundancy. Plain HTTP is restricted to loopback. Operators need independent hosts, trusted key distribution and authenticated encrypted transport before extending beyond the lab. A repeated signed query within its short window could elicit another pressure bit. The receiver rejects responses from earlier polls.

A malicious reporter can lie about its own pressure or withhold an answer. Two positive claims still require local evidence. Local admission does not wait for the peers. A compromised watcher holding a proposer token has the same bounded powers as any other local proposer. The two-report rule is a decision policy in the watcher. The gateway independently bounds all proposals, including those from a dishonest watcher.
