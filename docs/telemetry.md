# Live component exercise

This is an isolated integration test, with a real [Wazuh 4.14.1 agent](https://github.com/wazuh/wazuh-docker/blob/v4.14.1/wazuh-agent/docker-compose.yml), [manager](https://github.com/wazuh/wazuh-docker/blob/v4.14.1/single-node/docker-compose.yml) and [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/install/docker/). Image digests are fixed in `compose.telemetry.yaml`. The workload is synthetic. No external log source, search index, dashboard, production agent or customer dataset is used.

On a fresh Linux x86-64 checkout with Node 24.24.0 and Docker Compose v2, run `npm ci --ignore-scripts` and `bash deploy/telemetry.sh`. Use a separate checkout from the outlet exercise. The script creates private role views, builds the existing service image, starts internal networks and stops its project on exit. The manager and agent have no host ports and share no business credentials. Automatic enrollment is suitable only for this disposable, isolated sensor pair.

1. The driver creates a checkout. It sends one OTLP/HTTP log through the Collector. The [JSON exporter](https://github.com/open-telemetry/opentelemetry-collector/blob/main/exporter/otlphttpexporter/README.md) uses its own token. Verify the new export is blocked.
2. The enrolled agent reads a synthetic JSON line. A local manager rule emits an alert. The test pipes one matching manager record directly to a bounded bridge with only the Wazuh token. Raw alert bodies stay out of CI output. This is a one-event handoff, not a persistent forwarding queue.
3. The two normalized observations must belong to one case. A further export must fail while checkout continues. No automatic release occurs.

## Narrow OTLP contract

`POST /v1/logs` accepts one resource, one instrumentation scope and one log record per uncompressed JSON request. Use the [fixture](../tools/log-fixture.ts) as an example. The resource must identify `outlet-a17` and the record must name `member_export_review`, a stable event ID and a registered business reference. Required attributes must occur exactly once. The adapter accepts severity numbers 17–24 and checks the nanosecond event timestamp against the same age and clock-skew bounds as live Wazuh intake. Rule, scope and action are assigned locally. Free-text bodies do not enter policy or incident state. The Collector and its private sender network are trusted. A service name is not proof of identity.

The normal stack needs no containers. Provisioning adds a separate OTLP credential. Stop existing Compose services and back up their complete state before adding a role. Provisioning accepts additive role enrollment and rejects changes to existing values. Never publish the collector environment, Docker inspection output or raw manager records. A sender must retain unacknowledged records, inspect permanent rejections and retry transient failures using the same ID.
