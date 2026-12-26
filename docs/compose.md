# Independent outlet exercise

Use a fresh checkout, Node 24.24.0 and Docker Compose v2 on Linux. The process-only quick start is unchanged. Compose places five services on a dedicated [internal network](https://docs.docker.com/compose/how-tos/networking/) without publishing any host ports. The controller, ledger, gateway, detector and shop have separate writable directories and read-only role configurations. Two short-lived review containers each receive one signing key. The exercise driver has business, accounting, enrollment and observation credentials but no reviewer private key or execution role.

```sh
npm ci --ignore-scripts
export LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)"
npm run provision
docker compose build gateway
docker compose up -d --wait --wait-timeout 90
docker compose run --rm --no-deps exercise prepare
docker compose stop control
docker compose run --rm --no-deps exercise offline
docker compose run --rm --no-deps status
docker compose stop gateway
docker compose run --rm --no-deps exercise intake
docker compose stop shop
docker compose up -d --wait --wait-timeout 90 shop
docker compose run --rm --no-deps exercise intake
# Gateway evidence is unavailable. Expect a partial report and exit 1.
docker compose run --rm --no-deps status || test "$?" -eq 1
docker compose up -d --wait --wait-timeout 90 gateway
docker compose run --rm --no-deps exercise settle
docker compose run --rm --no-deps status
docker compose up -d --wait --wait-timeout 90 control
bash deploy/review.sh
docker compose down
```

1. The test driver enrolls a one-hour identity bound to store A17. The outlet accepts sales and export requests on its internal API. A sale replay returns the original sequence. Three exports of five synthetic rows trigger a real journal hold. The outlet identity cannot act at B03.
2. With the controller stopped the outlet commits a new sale, rejects a new export and retrieves the receipt for a previous export.
3. The gateway is stopped too. The shop saves a [provisional request](degraded-service.md) and rejects an export. The driver restarts the shop while still disconnected, then restores the gateway and checks that the same order settles once. The prior hold survives.
4. The driver posts the receipt and confirms that the case covers exactly three jobs and 15 rows. [The synthetic review script](../deploy/review.sh) starts the security reviewer, checks that sales still work while exports remain blocked, then starts the business reviewer. Each checks the gateway and the enrolled ledger before signing. Only after release readback can a new export commit.

For a supervised run replace the script with the following commands. Read the incident ID and version from the first command. Confirm the current version and exposure again before each vote. Substitute the actual values for the placeholders.

```sh
docker compose run --rm --no-deps exercise evidence
docker compose run --rm --no-deps review-security list
docker compose run --rm --no-deps review-security sign ID VERSION 15
docker compose run --rm --no-deps exercise one-vote
docker compose run --rm --no-deps review-owner list
docker compose run --rm --no-deps review-owner sign ID NEXT_VERSION 15
docker compose run --rm --no-deps exercise recover
```

The host operator still owns the enrollment directory, controls Docker and can run either command. Mount separation checks process authority. It cannot establish two independent human decisions on one host.

The [status reader](status.md) receives only two distinct, read-only credential mounts. Check the local hold before and after gateway loss. While the gateway is stopped, check the surviving outlet for one pending request. Treat missing output as a failed observation, even on exit 1. CI checks both the exit code and the response.

The shop stores a receipt mirror with unique request and gateway sequence keys. The gateway remains the sole effect boundary. A gateway timeout on the synchronous endpoints returns 503. Retry with the same input and key to recover a receipt. A separately committed external side effect would need its own reconciliation protocol.

Use a new isolated checkout for each complete run. The scenario deliberately uses fixed keys and a non-reusable principal. Stopping containers preserves state and credentials under `.guard/compose`. Provisioning refuses to overwrite a changed view. Never mount the operator view into a service or expose any ports. The bridge uses cleartext and assumes a trusted Docker host. This exercise demonstrates process and mount separation, not a compromise-resistant cluster.
