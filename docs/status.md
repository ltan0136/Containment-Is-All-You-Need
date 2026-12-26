# Check service progress during an outage

**English** · [简体中文](status.zh-CN.md)　[Home](../README.md) · [Acceptance criteria](enterprise.md)

Use a separate terminal in a running local lab. The reader starts no services and never issues a business operation or control command.

```sh
npm run status
npm run --silent status -- --json
```

The four-process launcher has no independent outlet. In the [isolated Compose lab](compose.md), use its short-lived reader instead. It runs even if the controller or gateway has stopped.

```sh
docker compose run --rm --no-deps status
docker compose run --rm --no-deps status --json
```

Append `--zh` in place of `--json` for Chinese. Each reading is a point in time. Read the timestamp of each source before acting.

## Interpret the evidence

| Direct observation | What it supports | What stays open |
| --- | --- | --- |
| Gateway, per scope | Unique core commits in the preceding 15 seconds and last commit time. A replay contributes no new row. | `quiet` means only older commits. `no_commits` means no recorded core commit. Neither measures demand or proves interruption. |
| Gateway admission | Active hold count on the sensitive action, manual takeover, temporary ceiling and expiry, unspent reservations, rolling and cumulative usage in native units | No hold does not imply permission. Other controls still apply. A queued instruction does not count as a hold. |
| Outlet, scoped to `store-A17` in Compose | Provisional and review queues separately, age since original intake of the oldest item in each | A request may already have committed if the reply was lost. Never add queue counts to commits or infer final delivery. |
| Controller and ledger | Independent unauthenticated health replies only | No worker progress, trust or completeness guarantee. Detector activity is unobserved. |

When control is lost, check the gateway directly. Compare the observed restrictions with the affected service and check whether other scopes continue. If the gateway disappears too, preserve pending work at the outlet. After restart, [reconcile by original request](degraded-service.md), including items still in review. An empty queue alone cannot prove correct recovery. Use [independent takeover](takeover.md) and [review](reviews.md) procedures separately.

## Automation and limits

- JSON schema 1 reports `observedAt`, a separate `sampledAt` for each available source, and `windowMs`. Times are UTC Unix milliseconds. The core window excludes its left endpoint and includes the sampling time. Temporary limits are as of that sample, even if they expire while the report travels.
- Each `rows[]` entry has `activity`, `recentCore`, `lastCoreAt` and `restriction`. A missing gateway gives `unknown` and null measurements. A source with a missing key, rejected request, timeout, invalid shape or stale time is reported independently. An absent local outlet is `not_configured`.
- `outlet.data.pending` and `outlet.data.review` each contain `count`, `oldestAt` and `more`. Subtract the oldest time from the outlet sample time for age. The reader fetches at most 101 rows per indexed queue. More than 100 reviews displays as `100+` with `more: true`. The pending queue has a hard cap of 100.
- Exit 0 means all configured **business evidence** was sampled. Exit 1 means a source is unknown or collection failed. Check for a partial JSON report. Exit 2 means invalid options. An unanswered controller probe alone does not invalidate business evidence.
- Each response has a 1.8 s deadline and 32 KiB limit. Redirects are rejected. Samples must fall inside the local collection interval with 25 ms clock tolerance and an overall interval no longer than 2.05 s. The sources do not form an atomic snapshot. A compromised source can lie.

## Access and upgrade

The local reader loads only `.guard/continuity.token` as a credential. Compose mounts two different reader keys and no state directory. It requires both credential files to exist before Docker starts the container. Inside the container, Node can read the application and the two mounted files. Both services expose [GET /v1/continuity](api.md) using their own key. Neither key grants access to raw journals, requests, approvals or writes. Normal gateway access auditing still runs. Protect aggregate reports as operational data.

For an existing lab, stop services and back up the complete state and credentials together. The local launcher adds the new role on startup. In Compose rerun `npm run provision` and rebuild the image before starting. The outlet upgrades v2 to v3 by adding an index on unresolved items. Older binaries cannot open v3. Keep a matched backup for rollback. Do not replace existing credentials to work around an enrollment error.

Run `node --test tests/continuity.test.ts` to check both outage orders, restart, review, authorization and missing evidence. CI also reads the running Compose services before, during and after a gateway outage.
