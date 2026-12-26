#!/usr/bin/env bash
set -euo pipefail
export LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)"
export COMPOSE_FILE=compose.yaml:compose.telemetry.yaml
trap 'docker compose down --remove-orphans' EXIT
npm run provision
docker compose config -q
docker compose build gateway
docker compose up -d --wait --wait-timeout 120 gateway ledger control collector manager
docker compose up -d agent
docker compose run --rm --no-deps exercise otlp
for attempt in {1..60}; do
  if docker compose exec -T manager /var/ossec/bin/agent_control -l 2>/dev/null | grep -q 'outlet-a17.*Active'; then
    echo 'Wazuh agent enrolled'
    break
  fi
  if [[ "$attempt" == 60 ]]; then echo 'Agent enrollment timed out'; exit 1; fi
  sleep 3
done
for attempt in {1..30}; do
  printf '%s\n' '{"event_type":"member_export_review","boundary":{"ref":"telemetry"}}' >> .guard/compose/outlet.ndjson
  sleep 3
  if docker compose exec -T manager grep -m1 'member_export_review' /var/ossec/logs/alerts/alerts.json 2>/dev/null |
     docker compose run --rm -T --no-deps bridge; then
    docker compose run --rm --no-deps exercise correlated
    exit 0
  fi
done
echo 'No acknowledged Wazuh alert'
exit 1
