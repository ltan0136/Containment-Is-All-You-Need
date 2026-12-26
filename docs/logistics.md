# Warehouse and express delivery

Two synthetic depots, `depot-L01` and `depot-L02`, share the gateway, independent ledger, detector, OPA decision path, human takeover and service objectives. Keep them isolated from carriers, warehouse management systems and customer data. No physical shipment is created.

```sh
node --test tests/logistics.test.ts tests/intake.test.ts
npm run logistics-drill
npm run logistics-drill -- 120
```

The [lab client](../tools/lab-logistics.ts) simulates several independent parties for these tests. No service receives all of those roles.

![One outbound lane paused while stock still arrives and an unaffected parcel reaches its recipient](tour/warehouse.jpg)

## Interrupt both depots

The [drill](../tools/logistics-drill.ts) runs two local outlets on separate databases. Each queues four receipts while the gateway is offline, restarts its queue and checks the committed sequences directly after reconnecting. Next the gateway stops with two batches staged. The ledger still records courier and recipient observations for 14 parcels, including one changed destination. All services stop. The driver checks a copy of the stopped state against an external checkpoint and starts fresh processes in an isolated directory. It retries both original dispatches before starting the ledger and verifies the original tracking IDs.

At the first depot the contradictory final scan survives a signed takeover and handback. At the other, three dispatches for the same lot trigger the normal detector and an OPA incident. Each depot rejects a previously approved request and 36 further proposals while restricted. Both continue to receive goods. Two fresh signatures, an independent receipt and a rollback trial allow the second depot to resume. The first remains in dispute.

| Default run | L01 | L02 |
| --- | ---: | ---: |
| Online receipts committed | 36 / 36 | 36 / 36 |
| Deferred receipts settled | 4 / 4 | 4 / 4 |
| Total received, including two initial lots of 20 | 80 | 80 |
| On hand | 72 | 60 |
| Delivered | 0 | 20 |
| In dispute | 8 | 0 |
| Duplicate debits or effects while restricted | 0 | 0 |

Each scope is independently checked against [the service objectives](resilience.md). The drill reads back every online lot, rechecks the journal, computes rolling and cumulative use and reconstructs inventory from recorded operations. The optional argument is a count of receipt rounds per depot from 36 to 120. These rounds run as fast as the local services respond. Only the original eight-scope study schedules rounds one second apart. A pass can include an ongoing dispute.

## Trace one lot

```mermaid
flowchart LR
  R["Receive 12 parcels"] --> L["Lot balance 12"]
  L --> S["8 staged, 4 on hand"]
  S -->|Courier confirms pickup| T["8 in transit"]
  T -->|Recipient confirms delivery| D["8 delivered"]
  S -->|Different manifest| Q["8 disputed"]
  T -->|Different manifest| Q
  Q --> H["Stop new dispatches at this depot"]
  H -.-> C["Keep receiving and checking stock"]
```

**Received = on hand + staged + in transit + delivered + disputed.** A core receipt registers stock. Its presence does not establish that all parcels are eligible to ship. Each lot has its own reference and immutable inbound count. The accounting writer independently reports that count. Without matching evidence the gateway cannot commit an outbound batch. Inventory is a book balance in the lab. A false inbound scan can overstate it.

A committed batch reduces on-hand stock immediately. A late scan advances custody without reducing stock again. A disputed parcel remains charged, with no automatic credit or resend. One depot can stop dispatching while another keeps working.

## Prepare and dispatch

1. A [named client](operations.md) submits `receive_stock` to the gateway for its own depot. A lot contains 1 to 1,000 parcels. The accounting writer independently records the original count. During gateway loss a depot outlet can [queue receipts](degraded-service.md) up to its smaller limits. A provisional receipt cannot authorize dispatch.
2. A named sender supplies a job and [manifest](../src/logistics/proof.ts). The manifest contains a depot, lot reference, synthetic carrier, destination zone and ordered unique package labels. The quantity must equal the number of labels. The gateway binds all these values, the current on-hand balance, original units, named sender, hold count and takeover generation to a one-minute intent.
3. The inspector recomputes that proposal. Security and owner each check and sign the same intent. A separate ledger attestation must match the original receipt and be less than 15 seconds old at commit. A [capacity reservation](reservations.md) can protect outbound throughput. It never reserves inventory or replaces shipping authority.
4. The sender submits the envelope. The gateway rechecks stock, active holds, manual mode, identity, budget and label uniqueness. It inserts the operation, tracking ID, manifest details and labels under one write lock. A retry of the same envelope returns the same tracking ID and current status. A new debit requires a new request, fresh approval and unused labels. The simple operation endpoint cannot issue shipments.

Example input to `POST /v1/parcels/prepare` after receiving lot `lot-7` at the first depot.

```json
{
  "job": {"scope":"depot-L01","ref":"lot-7","action":"dispatch_parcels","requestId":"pick-7","quantity":2},
  "manifest": {
    "scope":"depot-L01","ref":"lot-7","carrier":"express-a","destination":"zone-013",
    "labels":["PKG-00000001","PKG-00000002"]
  }
}
```

Labels are unique across both depots on this gateway. A batch may use part of one lot. A concurrent debit changes the stock snapshot, invalidating a competing approval even if the remaining stock could cover it. Accepted jobs respect a ceiling of 20 parcels per batch, 60 per rolling 15 seconds and 180 cumulatively at each depot. No second batch may leave before the previous pickup has been verified. At most 40 parcels per depot may be awaiting pickup or in transit in total.

## Check physical handoffs

The courier role can record pickup only. The recipient role can record final delivery only after pickup. Each sends the observed packing list, tracking ID and stage to the ledger. The ledger stores the digest and refuses any revision of an existing stage. A reader can retrieve an enrolled signature over that observation. The registrar relays it to the gateway. A signature alone cannot advance a different shipment, skip pickup or roll back a completed delivery.

The gateway compares the witnessed manifest digest with the approved list. A mismatch places the batch in dispute and blocks new dispatches for the entire depot. Receiving, inventory reads and incoming evidence for earlier shipments stay available. A valid pickup or receipt cannot close a separate incident hold. A closed incident does not resolve an outstanding dispute. Unresolved disputes need independent investigation outside this model. The detector continues to count committed dispatches and can restrict the third repeated batch on a lot.

Gateway schema v12 and ledger v5 migrate in place. Stop all services, preserve the whole state and its keys, then reprovision Compose if used. The launcher creates dedicated `courier.token` and `recipient.token` files. Only the ledger receives them among service processes. The offline doctor checks every debit, reconstructed label set, signed observation, ledger row and balance, returning aggregate counts only. The private gateway database retains synthetic labels and destinations. The ledger and local OS account remain trusted. These roles do not prove physical custody or independent individuals. The original four-profile model benchmark does not measure shipping performance.
