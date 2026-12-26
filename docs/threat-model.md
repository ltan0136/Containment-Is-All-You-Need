# Threat model and acceptance gates

[Security boundary](../SECURITY.md) · [Measurement protocol](evaluation.md) · [Architecture](architecture.md)

The protected assets are the right to commit an operation, the records or money represented by a job, the ability to keep serving a different workload, and the authority to restore access. Data are synthetic. A successful operation creates one durable local effect. Nothing here measures a real transfer or delivery.

## Trust and failure assumptions

| Condition | Capability or failure | Required property | Observable evidence |
| --- | --- | --- | --- |
| Active client | Valid business requests, including multiple references and concurrent submissions | Bound both the number and size of effects per registered scope across references | HTTP and corresponding gateway rows, measured before as well as after a hold |
| Slow or stopped detector | No fresh decisions | A local bound must not require polling | Admitted jobs and units while the detector is stopped |
| Offline controller | No new central holds or releases | Maintain existing holds, constrain new exposure, preserve checkout and unaffected scopes | Separate outage-before and outage-after experiments |
| Compromised intake identity | Plausible false signals, duplicates and conflicts | Never block a core action, preserve distinct evidence, bound review load | Signal, case, vote and collateral-denial counts |
| Executor credential used alone | May request a targeted restriction | Must not retire a hold without a committed review | Gateway state before and after a negative authorization check |
| Unavailable or conflicting witness | Missing or inconsistent observation | No release on absent, stale or contradictory evidence | Recovery tests, case history and readback |
| Compromised decision service | Can remain live and return a wrong recommendation | Independent checks on action, scope, impact and restoration authority | [Incorrect or stale recommendations](../tests/autonomy.test.ts), [foreign ledger enrollment](../tests/witness.test.ts) and [direct takeover](../tests/safety.test.ts). Arbitrary compromise of the trusted gateway is excluded |
| Lost gateway, administrator or shared OS account | Can rewrite local state, read credentials or stop all processes | Outside a single host's guarantees | Requires independently administered replicas, identity and recovery paths |

An outage removes an answer. A compromise can provide a plausible but wrong answer. Neither a health check nor a successful retry distinguishes them. Components are trusted only for the functions specified in SECURITY.md. In particular a matching payment receipt does not prove that exported member data are safe.

## Three stages and their evidence

1. **Trusted deterministic defense.** Establish repeatable measurements, local admission limits, restricted execution authority, correlation without losing evidence, independent review and domain-specific recovery. Follow with identity, dependency and audit controls, separate deployment and real telemetry adapters. No AI dependency on the request path.
2. **Autonomous decisions.** Start with read-only analysis of untrusted events, including prompt injection. Measure risk and business impact on held-out cases. Admit bounded action only after independent policy validation. Compare fixed rules, single and cooperating agents on identical demand. An agent must be unable to remove protections or halt essential service.
3. **Operations under sustained partial compromise.** Separate failure domains and control paths, exercise misleading peers as well as unavailable ones, preserve a minimum service level, require trusted recovery and human takeover, and measure cumulative harm throughout repeated disturbances.

The [verification guide](verification.md) maps each requirement to a command or CI job. The [sustained exercise](resilience.md) reports minimum service and exposure separately for every registered scope. The [agent comparison](agent-comparison.md) evaluates a single planner and two cooperating workers against matched demand. Both use synthetic inputs.

A capability is demonstrated only by its verification record. A passing test of the harness does not mean all these requirements hold. Each stage carries the earlier regression checks forward.
