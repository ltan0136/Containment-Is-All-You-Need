# Independent outlet exercise

Use a fresh checkout, Node 24.24.0 and Docker Compose v2 on Linux. The process-only quick start is unchanged. Compose places five services on a dedicated [internal network](https://docs.docker.com/compose/how-tos/networking/) without publishing any host ports. The controller, ledger, gateway, detector and shop have separate writable directories and read-only role configurations. Only the short-lived test driver has the shared operator view and signing files.

```sh
npm ci --ignore-scripts
export LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)"
npm run provision
docker compose build gateway
docker compose up -d --wait --wait-timeout 90
docker compose run --rm --no-deps exercise prepare
docker compose stop control
docker compose run --rm --no-deps exercise offline
docker compose stop gateway
docker compose run --rm --no-deps exercise intake
docker compose stop shop
docker compose up -d --wait --wait-timeout 90 shop
docker compose run --rm --no-deps exercise intake
docker compose up -d --wait --wait-timeout 90 gateway
docker compose run --rm --no-deps exercise settle
docker compose up -d --wait --wait-timeout 90 control
docker compose run --rm --no-deps exercise recover
docker compose down
```

1. The test driver enrolls a one-hour identity bound to store A17. The outlet accepts sales and export requests on its internal API. A sale replay returns the original sequence. Three exports of five synthetic rows trigger a real journal hold. The outlet identity cannot act at B03.
2. With the controller stopped the outlet commits a new sale, rejects a new export and retrieves the receipt for a previous export.
3. The gateway is stopped too. The shop saves a [provisional request](degraded-service.md) and rejects an export. The driver restarts the shop while still disconnected, then restores the gateway and checks that the same order settles once. The prior hold survives.
4. The driver restores evidence and checks that both votes cover exactly 15 rows. Only after release readback can a new export commit.

The shop stores a receipt mirror with unique request and gateway sequence keys. The gateway remains the sole effect boundary. A gateway timeout on the synchronous endpoints returns 503. Retry with the same input and key to recover a receipt. A separately committed external side effect would need its own reconciliation protocol.

Use a new isolated checkout for each complete run. The scenario deliberately uses fixed keys and a non-reusable principal. Stopping containers preserves state and credentials under `.guard/compose`. Provisioning refuses to overwrite a changed view. Never mount the operator view into a service or expose any ports. The bridge uses cleartext and assumes a trusted Docker host. This exercise demonstrates process and mount separation, not a compromise-resistant cluster.
