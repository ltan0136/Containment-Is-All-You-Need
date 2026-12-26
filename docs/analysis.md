# Read-only statistical analysis

`npm run advise -- store-A17` queries the running local gateway with only `.guard/analyst.token`. Its only permitted route is `GET /v1/observations/{scope}`. The gateway returns counts for two adjacent 15-second windows of **committed** work, with job and unit ceilings. An existing restriction can suppress observed activity. Absence of activity must never authorize release.

No log text, source name, prompt, URL, customer identifier, request key or raw reference crosses the model input boundary. The strict numeric schema rejects extra fields. Text embedded in an opaque reference contributes to a distinct count only. The model has no tools, shell, external model provider, bearer grants or vote path. This avoids executing instructions hidden in logs. It does not test the behavior of a future language model that reads free text. A caller can still distort numeric inputs by changing business activity.

## Model card

Gateway schema v5 adds a scope/action/time index without changing historical effects. The query counts each committed effect once, including any legitimate usage. A gateway refusal before commit, such as a quota rejection, creates no effect row. A [client deadline](verification.md) can expire after a commit and does not remove it. The data show demand that was served, so they systematically understate attempted activity after restrictions begin.

The [random forest implementation](https://github.com/mljs/random-forest) trains on 288 synthetic episodes at startup with 31 trees, depth capped at seven and a fixed seed. Inputs describe pressure relative to the current limits, reference concentration, recent change and core traffic. Outputs are a fraction of tree votes, **not calibrated probabilities**. A score of at least 0.8 flags the observation for review. An empty current window is idle. No signing key or customer dataset is required.

Training and validation use different seeded episodes from six behavior families. Final testing adds maintenance and low-intensity activity as unseen families. Ground-truth labels describe the generating scenario, not a finding of real misconduct. Each observation precedes the simulated future interval. Labels, group membership and subsequent demand are excluded from the feature vector. The generator and the model are published together so apparent success cannot be mistaken for blind field validation.

The analyst runs separately from deterministic services. Replaying genuine telemetry requires explicit permission, redaction, independent labels, time-separated evaluation and review of drift. Do not use the synthetic score for production enforcement.

## Demand and intervention costs

`npm run benchmark` trains a second 31-tree forest with seed 1129 on the same training split. It predicts the greater of next-window job pressure and unit pressure. A value of 1 means demand reaches a rolling ceiling. The reference forecast repeats the current pressure. Mean absolute error (MAE) is in fractions of a ceiling. Inference time varies by host. Use `npm run --silent benchmark` for JSON.

Only a review flag with at least 50% current pressure and 90% forecast pressure produces a limit recommendation. It proposes keeping at least 75% of the sensitive rolling ceilings, rounded up. The read-only CLI shows the proposed reduction in jobs and domain units. It cannot set a cap. A lower ceiling can leave zero immediate headroom once consumption has already reached it.

| Held-out test of 384 episodes | True flags | False flags | Missed risky episodes |
| --- | ---: | ---: | ---: |
| Fixed reference peak of at least three | 64 | 18 | 128 |
| Analyst review | 80 | 17 | 112 |
| Proposed temporary limit | 36 | 14 | 156 |

The peak comparison uses one window snapshot. The live journal detector also tracks sequence, resets counters and emits alerts. A limit is a stricter decision than a review. The test split has 192 risky and 192 legitimate episodes, so these counts cannot predict alert volume at a different prevalence.

Validation MAE is 0.338 against 0.454 for persistence. Test MAE is 0.377 against 0.421. On unseen maintenance traffic it rises to 0.922 against 0.539 and the planner proposes 14 unnecessary limits in 48 episodes. On unseen slow activity it proposes just 2 limits in 48 risky episodes. These failures constrain how much authority should be delegated. A [separate maintenance study](calibration.md) measures two possible corrections on new draws and keeps this historical test intact.

For a stress estimate, the evaluator replays the same synthetic future burst twice. Both paths assume two windows of prior history, no other holds and no capacity aging out during the burst. They divide future units evenly across jobs, placing remainder units first. The baseline checks single, rolling and cumulative limits. The alternative additionally applies each proposal. All jobs inherit the scenario label. The comparison omits partial windows, historical usage beyond the two windows, scheduling effects and real-world costs.

| Test impact relative to fixed ceilings | Risky units withheld | Legitimate units withheld |
| --- | ---: | ---: |
| Member rows | 127 | 0 |
| Refund cents | 57,757 | 11,234 |
| Broadcast recipients | 378 | 178 |
| External copies | 9 | 0 |

These are conditional estimates for **all** suggestions. The test does not execute refunds, transmit data or measure actual losses. The [live evaluation](evaluation.md) separately checks committed effects and core continuity.
