#!/usr/bin/env bash
# Synthetic acceptance orders only. Keep both reviewer private keys outside the driver.
set -euo pipefail
evidence="$(docker compose run --rm --no-deps -T exercise evidence)"
read -r incident version <<< "$evidence"
[[ "$incident" =~ ^[0-9a-f-]{36}$ && "$version" =~ ^[1-9][0-9]*$ ]]
docker compose run --rm --no-deps -T review-security sign "$incident" "$version" 15
docker compose run --rm --no-deps -T exercise one-vote
docker compose run --rm --no-deps -T review-owner sign "$incident" "$((version+1))" 15
docker compose run --rm --no-deps -T exercise recover
