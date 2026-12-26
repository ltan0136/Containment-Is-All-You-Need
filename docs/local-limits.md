# Local limits and release authority

The gateway checks the registered sensitive action for the whole scope in the same immediate SQLite transaction as each new write. A committed request replays before this check. Changing its quantity is a conflict. A core request does not spend a sensitive allowance. Existing holds take precedence. No detector, controller, model or network round trip is required for the check.

| Action | Gross unit per committed job | Per job | Rolling 15 s | Cumulative |
| --- | --- | ---: | ---: | ---: |
| Member export | Synthetic rows in the job | 50 | 200 | 400 |
| Refund | Full anchored cents | 50,000 | 100,000 | 200,000 |
| Broadcast | Anchored count, or the selected count under [delivery verification](delivery.md) | 100 | 500 | 1,000 |
| Report export | Synthetic external copies | 5 | 10 | 20 |
| [Warehouse dispatch](logistics.md) | Manifest labels | 20 | 60 | 180 |

Each scope also has an independent ceiling of 100 jobs in 15 seconds and 200 cumulative jobs. Limits are inclusive. The window excludes the exact lower endpoint and conservatively includes records dated ahead of the gateway clock. A large clock advance can expire a rolling window. The cumulative limit still applies. Check usage with `npm run operator -- budget store-A17`.

For retail and report jobs an optional positive integer `quantity` defines the actual synthetic effect, defaulting to one. Payment and messaging jobs cannot supply it. The immutable anchor sets the ordinary charge. Enrolled delivery jobs additionally require exact content and audience proof. Each warehouse dispatch requires a quantity matching its approved packing list. A real connector must derive size from the authoritative output, bind the same payload to execution and separately verify recipients, classification and destinations. These example thresholds are lab parameters, not calibrated risk tolerance. They do not bound data held outside the gateway.

Rolling limits expire with time. Cumulative use survives restarts, new references, successful reviews and replay. The current cumulative budget covers the retained journal. Exhaustion suspends that scope's sensitive operation even after incident closure. Core traffic continues. Do not erase history to renew it. Controlled replenishment requires a separate authorization decision. The rollback-only trial tests the scoped hold, consumes no budget and cannot replenish it.

## Upgrade and recovery

Stop the stack and back up the entire directory before migrating. Gateway schema v2 adds quantity, gross exposure, a usage index and successful trial receipts in one transaction. Old retail and bank jobs count as one each. Other jobs use their original anchor. Prior usage can exhaust a limit immediately. Roll back with the backed-up copy and matching binaries only.

The launcher provisions a separate private release credential. The executor can apply, inspect and test holds but cannot retire them. The release credential cannot create or trial a hold. A release requires a matching gateway trial receipt. [Signed reviews](reviews.md) supersede unsigned legacy trials. A lost response is reconciled by readback. A retired ID cannot be reactivated. The same controller still holds both service capabilities.

## Matched reference results

With local checks on Windows and Node 24.24.0, the [same demand](evaluation.md) yielded 100 of 500 distributed retail jobs, 100 of 160 retail jobs during early outage, and 96,000 of 480,000 refund cents during outage. Previously those three cohorts committed all risky jobs. All sampled core and peer operations completed. One legitimate sensitive operation in each of these three target cohorts was denied, giving normal completion of 75/76, 24/25 and 3/4 respectively. The executor-only test returned 403 with zero unauthorized releases. Timing-dependent burst counts are reported on each run.
