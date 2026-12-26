# Single and cooperating decision agents

Run `npm run --silent compare` after installation. No running stack or external model account is needed. Use `npm run agent -- store-A17 --team --watch` to exercise the optional pair against an [explicitly enabled gateway](autonomy.md). The default stack denies every new proposal.

## Decision protocol

The single planner uses the risk and pressure models in [the model card](analysis.md). In team mode the same planner and an impact reviewer receive a copy of the same strict numeric observation in two worker threads. They receive no tokens or text in their messages. The reviewer trains a separate 31-tree classifier with seed 2897. Its positive label means the proposed cap would have withheld at least one risky job above the baseline in the training replay. A majority vote supports intervention. Both workers must agree to propose a limit.

A missing, late or malformed vote causes abstention. Responses bind to one outstanding sequence and batch size. The CLI uses a two-second response deadline. Worker initialization must succeed before the agent starts. Worker separation is for independent computation within one runtime. It offers no protection against host compromise, malicious dependencies or the shared synthetic assumptions behind both models.

## Matched synthetic episodes

The report includes validation and test sets, cold startup time and batch inference time. The single path includes scoring. The paired path includes worker communication. The eligibility column applies the same local pressure predicate to each proposal, assuming fresh evidence, explicit authorization, no prior grants and no active holds. Do not interpret these estimates as successful HTTP writes.

| Test split with 192 risky and 192 legitimate episodes | Risky proposals | Legitimate proposals | Eligible risky | Eligible legitimate |
| --- | ---: | ---: | ---: | ---: |
| Single planner | 36 | 14 | 17 | 7 |
| Planner and impact reviewer | 12 | 7 | 12 | 7 |

The additional reviewer reduces raw false proposals. Once the deterministic policy is applied, the pair produces the same number of eligible false positives and gives up nine prevented external copies in this replay. Neither path warrants default activation. The JSON reports the cost by business unit. Timing depends on load and machine.

## Actual gateway replay

Each experiment creates a fresh gateway without the central detector or controller. Two scopes receive the same 24 requests in the same order, after initial references are registered. The local planner has a single decision opportunity after 120 rows of sensitive work. Every HTTP result is cross-checked against committed SQLite effects. The same trace is scored again with all requests labeled legitimate to show the cost of identical-looking maintenance.

| Jobs before decision | Rows per job | Synchronous fixed rule | Gateway alone | Single | Pair |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 40 | 120 | 200 | 120 | 200 |
| 10 | 12 | 36 | 192 | 144 | 144 |

Numbers are gross member rows committed by the labeled sensitive jobs. The fixed reference is an idealized synchronous three-per-reference hold. Its lower exposure comes with more collateral denial. For example, if all requests in the second trace were legitimate, the fixed rule would serve 6 of 24, the gateway alone 20, and either agent 16. Both core requests complete for all four paths. Open and full-stop counterfactuals are included in JSON. The trials do not establish an advantage against the full online system or real traffic. See [the separate live evaluation](evaluation.md) for controller and detector behavior.
