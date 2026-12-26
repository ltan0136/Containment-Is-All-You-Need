# Alert intake and evidence review

[API index](api.md) · [Example records](../examples/wazuh.ndjson) · [Recovery policy](../policy/guard.rego)

## Compare historical records without taking action

```sh
npm run replay
npm run replay -- local-data/redacted.ndjson
```

Use synthetic or authorized, redacted data only. The CLI reads a regular NDJSON file up to 8 MiB, bounds individual records at 16 KiB and outputs aggregate counts. It never connects to the controller or reads its credentials. It applies the source mapping and OPA containment rule. It deliberately skips the live time window and business-record lookup. An eligible count is not a claim that the activity was malicious.

For repeated source IDs the first eligible normalized record is retained in memory. An identical normalized event counts as a duplicate. Changed decision fields count as an ID collision. The seven-record fixture is hand-authored and has no statistical significance.

## Submit a current local event

`POST /v1/integrations/wazuh` on port 8410 accepts a restricted subset of the [Wazuh 4.14 JSON alert object](https://documentation.wazuh.com/4.14/user-manual/capabilities/active-response/custom-active-response-scripts.html). Supply the alert object itself. `data.boundary.ref` is a custom decoder field required by this project. The numeric rule IDs and agent assignments are specific to this lab.

| Agent ID | Bound scope | Allowed rule | Operation chosen locally |
| --- | --- | --- | --- |
| 001 | store-A17 | 120101 | export_members |
| 002 | merchant-M21 | 120102 | batch_refund |
| 003 | account-U08 | 120103 | broadcast |
| 004 | desk-F06 | 120104 | export_report |

The connector uses the single-purpose `wazuh` bearer token in `.guard/wazuh.token`. The journal detector has a separate identity. Neither token authorizes the other's route. Do not mount the whole state directory into an adapter.

The endpoint checks a timezone-aware timestamp, up to 300 seconds old or 30 seconds ahead, a numeric dotted ID, a registered agent, a matching rule at level 12–16, and a business reference already committed in the gateway. The controller discards unrelated fields and retains the normalized reference. Use opaque reference IDs. The dedicated namespace starts with `wz-`. Alert IDs must be unique per agent. Source mapping assumes one trusted manager. A bearer token authenticates the sender but cannot establish the truth of a report.

A 202 response records acceptance. It does not guarantee that enforcement is complete. A 409 indicates reuse with different decision fields, 422 a policy, time or reference rejection, and 503 an unavailable gateway. For a fresh local example run `npm run case-study`. The historical fixture intentionally fails the live age check.

## Resolve a financial discrepancy

An authorized accounting workflow attests a separately verified correction. The app never initiates a money transfer. The lab exercises a single supplement to the immutable original amount.

1. The accounting role posts `{ticket, incidentId, scope, ref, originalUnits, delta}` to `POST /v1/adjustments` on port 8412. Tickets follow `ADJ-` and 4–32 uppercase letters or digits. A signed, nonzero delta is in cents. The corrected amount must be between 1 and 1,000,000,000 cents. A matching replay is idempotent. A changed payload for the same ticket returns 409.
2. The security role submits `{version, ticket}` to `POST /v1/incidents/{id}/rechecks` on port 8410. The controller looks up `GET /v1/adjustments/{ticket}` using the ledger reader role. The incident, reference, scope, original amount and calculated total must match. The original receipt stays intact.
3. A successful request enters `checking` with no votes. The worker reads back the active hold, both business records and the ticket. The security and owner roles each approve the current version. Evidence is re-read before the rollback-only trial. An unavailable dependency cannot authorize a new release.
4. After an isolated trial failure, security can request a recheck with the current `version` only. Previous votes are never inherited. A changed adjustment, missing hold, or privacy mismatch has no override route.

For a running local stack the corresponding CLI commands are below. Replace the example arguments with the actual case ID, version and independently justified adjustment. Use the second command without a ticket only for trial failure.

```sh
npm run operator -- adjustment INCIDENT_ID ADJ-1086 1800
npm run operator -- recheck INCIDENT_ID VERSION ADJ-1086
npm run operator -- inspect INCIDENT_ID
```

## Upgrading the local lab

Stop all four processes and back up the complete state directory before opening existing data with a new build. The ledger applies a transactional schema migration from version 1 to 2. It keeps original statements and adds an append-only adjustment table. Existing accounts retain their role tokens. A separate intake token is added on the next launch. An older binary cannot read the new ledger schema. Use a separate copy of the pre-upgrade state for rollback tests.
