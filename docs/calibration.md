# Maintenance traffic and low-intensity activity

Run `npm run --silent calibration`. The [offline study](../tools/calibration.ts) neither starts a service nor exports a model. The [original benchmark](analysis.md), [agent comparison](agent-comparison.md) and [gateway policy](autonomy.md) remain in place. Automatic proposals are off by default.

**Decision.** Keep both candidate approaches out of the live path. Raising the intervention threshold lost too much coverage on the selection split. Adding two training families reduced false interventions but also removed most eligible interventions on risky traffic. The latter model deserves separate evaluation for read-only triage, where the cost of a review differs from the cost of withholding a job.

## Design and limits

The historical experiment identified a maintenance failure. This follow-up uses new draws from the same public generator. It measures generalization within the simulation. It cannot establish performance against independent workloads. Four action families are represented. Depot custody and recipient verification are outside this numerical model.

| Stage | Episodes | Seeds and use |
| --- | ---: | --- |
| Original training | 288 | Seed 4091, six families, 48 per family |
| Extended training | 384 | Exact original prefix plus 48 maintenance and 48 slow episodes from the continued stream |
| Threshold selection | 1,536 | 13007, 14243, 15401, 16633 |
| Paired evaluation | 3,072 | 20411, 21613, 22901, 24181, 25219, 26561, 27809, 29101 |

The published validation and test seeds 7121 and 9209 remain outside fitting and selection. A test checks that expansion preserves the original training rows. Both forests are refit using the same model settings. Only the nine validated numeric features enter inference. Scenario labels and future traffic are available to fitting and evaluation only. The eight evaluation seeds sample different workloads with fixed training and forest seeds. Their results describe workload variation, with no estimate of training variance or field prevalence.

Both arms retain the standard 0.8 vote threshold for a **review flag**, the forecast check and the deterministic local eligibility predicate. The extra threshold only filters **limit proposals**. Vote fractions are uncalibrated scores. The eligible column additionally requires local pressure of at least 50% and below 100%, at least three jobs and the concentration or distinct-reference condition. This simulation assumes opt-in, fresh observations and no other restrictions. It never sends a proposal.

The selection grid is 0.80, 0.85, 0.90, 0.95 and 1.00. Require at least 90% of the original eligible risky count and no increase in eligible false positives on the selection set. This experimental floor is a design choice, with no claim that it is an acceptable operational loss. Minimize false positives, then maximize risky interventions, then prefer the higher threshold. On these draws the reference has 57 eligible risky and 40 eligible legitimate episodes. Only 0.80 qualifies for the original training set. Even at 0.80 the extended model has only 18 risky and 2 legitimate episodes. It has no feasible threshold. Its results below use 0.80 for diagnosis alone.

## Where the decisions diverge

Each class has 1,536 episodes. A pair in this table counts risky / legitimate episodes. The same ordered input goes through each policy.

| Arm | Flagged for review | Proposed limits | Eligible limits |
| --- | ---: | ---: | ---: |
| Frozen reference | 625 / 181 | 261 / 152 | 127 / 92 |
| Threshold selection only | 625 / 181 | 261 / 152 | 127 / 92 |
| Extended training, diagnostic only | 629 / 39 | 164 / 7 | 29 / 0 |

Of the 92 reference false interventions, 90 are maintenance. On the same 384 maintenance episodes the extended arm flags 3 for review and issues 2 proposals, neither eligible. Across all workloads it removes 100 eligible risky interventions and adds 2, a net loss of 98. Of the 384 slow episodes, only two meet local eligibility irrespective of either model. Review flags there rise from 9 to 175, but eligible interventions stay at zero. Distributed-risk review flags drop from 173 to 54. A better aggregate review count can conceal that shift.

Different seeds can produce identical observations. A supplemental sensitivity check excludes the 56 evaluation rows whose numeric feature vectors also occurred in extended training or selection. Eligible counts remain 127 / 92 and 29 / 0 in the remaining 3,016 rows. This check does not alter selection. The full report includes per-family counts, paired gains and losses, and results for every evaluation seed.

## Business impact

The [same replay assumptions](analysis.md#demand-and-intervention-costs) apply to all arms. Numbers are the additional **units withheld** above standard ceilings if eligible proposals took effect before the next burst. Each column keeps its native unit. The threshold-only arm matches the reference.

| Native unit | Risky, reference | Risky, extended | Legitimate, reference | Legitimate, extended |
| --- | ---: | ---: | ---: | ---: |
| External copies | 25 | 25 | 0 | 0 |
| Refund cents | 582,458 | 33,452 | 151,695 | 0 |
| Member rows | 1,606 | 197 | 289 | 0 |
| Broadcast recipients | 3,766 | 956 | 943 | 0 |

To recommend a further independent replay, the study additionally requires fewer eligible false interventions overall, no increase on any seed, at least 90% of the reference eligible risky count, and a per-unit check. For each unit, both risky jobs and risky volume withheld must retain at least 90% of their reference values. Neither legitimate jobs nor legitimate volume withheld may increase. A pass would recommend another experiment only. There is no deployment branch.

The [regression tests](../tests/calibration.test.ts) check frozen reference counts, split separation, a candidate that suppresses every proposal, paired accounting and a case where aggregate progress conceals a unit-level regression. Review a changed experiment design before refreshing expected values.
