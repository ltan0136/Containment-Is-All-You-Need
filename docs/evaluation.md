# Measuring defense and interruption

Run `npm run --silent evaluate` on Node 24.24.0 after `npm ci --ignore-scripts`. The command creates fresh loopback stacks, prints aggregate JSON and removes its temporary state. No target address, real identity, customer record or production connector is accepted. The [threat model](threat-model.md) lists the acceptance gates.

## Protocol

- Generate an ordered, labeled workload with unique request keys. Seed the necessary references outside the sample. For every 20 risky jobs include a target and peer core request and one legitimate peer job. Finish with one legitimate job in the target scope. Labels stay in the harness.
- A accepts all demand. B stops everything. C applies the fixed three-observation rule synchronously in one conceptual window, then denies sensitive operations in that scope. A–C are counterfactual calculations. D sends the same demand to the real stack in batches of eight with 60 ms worker polling. Scheduling within a batch can vary. [E1 and Eteam](agent-comparison.md) exercise bounded autonomy in a separate matched replay. The [resilience run](resilience.md) evaluates service objectives across the four industries.
- Wait for the journal checkpoint and, when online, delivery of pending messages. After shutdown compare each status to a read-only database query by request key, scope, reference and action. Require 100% completion for the sampled core operations and all peer traffic. Missing, extra or inconsistent effects and unexpected statuses fail the run. No timing threshold determines success.
- Exposure sums committed risky jobs times a known fixture quantity. One synthetic retail job represents one member row. A refund represents the full anchored amount in cents. These are gross units, including repeats, not unique people or net settled losses. Never add rows to cents.
- Completion and false blocking divide completed and denied normal requests respectively by all labeled normal requests, including legitimate sensitive jobs. A missing denominator yields null. First denial measures elapsed time to the first observed 423 on a risky job. Null means no such response during the sample. Recovery measures from the start of synthetic voting through the first successful post-closure operation. It excludes human waiting.
- Storage is allocated database pages for gateway, detector and controller after shutdown, including workload data. It excludes WAL, the ledger, memory and CPU. Keep metrics separate until defensible costs exist. Backlog is a lower bound of two votes per distinct case, before retries or expiry.

## Reference observations before local limits

One Windows run on Node 24.24.0 with the unchanged v0.3.0 services at `d69b983`. These counts describe this bounded workload. They are neither population rates nor upper bounds.

| Scenario | Risk jobs committed / requested | Exposure | Normal completed | Core completed | First denial |
| --- | ---: | ---: | ---: | ---: | ---: |
| 250 retail references | 500 / 500 | 500 rows | 76 / 76 | 50 / 50 | none |
| One retail reference | 61 / 160 | 61 rows | 24 / 25 | 16 / 16 | 217 ms |
| Controller already down | 160 / 160 | 160 rows | 25 / 25 | 16 / 16 | none |
| Refunds during outage | 20 / 20 | 480,000 cents | 4 / 4 | 2 / 2 | none |

The distributed workload produced zero cases. During the retail outage 53 messages remained queued. A separate authorization fixture recorded one unapproved retirement, while ordinary reviewed recovery took 114 ms. Fifty distinct eligible Wazuh-format signals for one reference produced 50 cases and at least 100 votes. Re-run the command to measure a new revision. Scheduling, disk speed and timer resolution affect the observed burst and timings.

The [existing continuity run](verification.md) covers a different interval, after a confirmed hold. The two intervals must be reported separately. Recovery evidence is still a simplified proxy. The corpus cannot establish resistance to unknown threats.
