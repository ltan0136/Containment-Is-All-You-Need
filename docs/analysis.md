# Read-only statistical analysis

`npm run advise -- store-A17` queries the running local gateway with only `.guard/analyst.token`. Its only permitted route is `GET /v1/observations/{scope}`. The gateway returns counts for two adjacent 15-second windows of **committed** work, with job and unit ceilings. An existing restriction can suppress observed activity. Absence of activity must never authorize release.

No log text, source name, prompt, URL, customer identifier, request key or raw reference crosses the model input boundary. The strict numeric schema rejects extra fields. Text embedded in an opaque reference contributes to a distinct count only. The model has no tools, shell, external model provider, bearer grants or vote path. This avoids executing instructions hidden in logs. It does not test the behavior of a future language model that reads free text. A caller can still distort numeric inputs by changing business activity.

## Model card

Gateway schema v5 adds a scope/action/time index without changing historical effects. The query counts each committed effect once, including any legitimate usage. A deadline or quota rejection creates no row. The data show demand that was served, so they systematically understate attempted activity after restrictions begin.

The [random forest implementation](https://github.com/mljs/random-forest) trains on 288 synthetic episodes at startup with 31 trees, depth capped at seven and a fixed seed. Inputs describe pressure relative to the current limits, reference concentration, recent change and core traffic. Outputs are a fraction of tree votes, **not calibrated probabilities**. A score of at least 0.8 flags the observation for review. An empty current window is idle. No signing key or customer dataset is required.

Training and validation use different seeded episodes from six behavior families. Final testing adds maintenance and low-intensity activity as unseen families. Ground-truth labels describe the generating scenario, not a finding of real misconduct. Each observation precedes the simulated future interval. Labels, group membership and subsequent demand are excluded from the feature vector. The generator and the model are published together so apparent success cannot be mistaken for blind field validation.

The analyst runs separately from deterministic services. Replaying genuine telemetry requires explicit permission, redaction, independent labels, time-separated evaluation and review of drift. Do not use the synthetic score for production enforcement.
