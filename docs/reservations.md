# Reserve capacity for an approved job

A busy scope can exhaust its allowance before a scheduled job arrives. The gateway can set aside part of its existing allowance for a named client. New reservations are **off by default**. Enable issuance on one local scope with `npm start -- --reserve desk-F06`. This switch can coexist with `--autonomy SCOPE`. The controller and model cannot issue reservations. Existing restrictions always apply.

## Capacity accounting

| Scope type | Maximum pending volume | Normal 15-second ceiling | Cumulative ceiling |
| --- | ---: | ---: | ---: |
| Retail | 50 member rows | 200 | 400 |
| Payments | 25,000 cents | 100,000 | 200,000 |
| Social | 125 recipients | 500 | 1,000 |
| Bank | 2 external copies | 10 | 20 |

Pending jobs use at most a quarter of the window, rounded down in the native unit, and at most 25 job slots. Each job must also fit the original single-job limit. Each promise expires two minutes after preparation. These are lab parameters. A reservation represents a claim on available space. It does not increase any limit, replenish historical totals or guarantee execution.

The gateway checks committed usage plus all outstanding reservations and the candidate against rolling and cumulative limits for jobs and volume. Ordinary traffic cannot consume the outstanding share. On the exact approved request it removes only that claim, then repeats the full admission check with the current temporary ceiling. The debit and operation are one SQLite transaction. Failure rolls back both. A subsequent temporary reduction can delay a reservation until the window clears. Core operations use no reserved capacity and win a collision with an unused request ID.

## Prepare, verify and use

1. Register a [named client](api.md) for the selected scope. Its authorization must outlive the reservation. Commit the core reference and independently post the original receipt. The generic bootstrap token cannot book capacity.
2. Use that client to send the exact sensitive operation to `POST /v1/reservations/prepare`. Preparation allocates nothing. The returned intent binds its ID, client, reference, complete operation, amount, native unit, exposure, issuance and expiry, takeover generation and number of holds ever created on the scope.
3. Review the planned job independently. Confirm the intent against `POST /v1/reservations/check` with the inspector role and against `POST /v1/reservation-attestations` on the ledger with the receipt reader. A matching receipt establishes the anchor units. Each reviewer is responsible for the business purpose and intended quantity.
4. Security and the business owner sign the same intent under separate [reservation statements](../src/reservation-proof.ts). Obtain a fresh ledger match for the final submission. The named client posts `{intent, signatures: {security, owner}, witness}` to `POST /v1/reservations`. The gateway validates both signatures, the separately enrolled ledger proof, identity, scope, time, local state and remaining capacity. A ledger proof is valid for less than 15 seconds at issuance. Neither incident votes nor a manual return can authorize a booking.
5. Submit the unchanged job through `POST /v1/operations` using the original client. There is no priority field. A committed replay returns its original sequence once the caller is authorized. A request with the same reserved ID but different facts cannot spend the claim.

A hold, manual takeover or client revocation retires outstanding claims immediately. A hold that has since been released still invalidates a draft prepared before it. A takeover also advances the local generation. Stopping issuance on restart leaves existing promises in force until expiry, use or invalidation. Expiry returns unused capacity automatically. Expired or retired request IDs cannot silently become new sensitive work. Use a fresh request ID and review for a new booking.

The observer budget shows aggregate outstanding jobs and volume separately from committed usage. The gateway stores the exact approval for replay and audit. Access logs omit the payload and credentials. Protect the database, keys and backups as described in [SECURITY](../SECURITY.md). The synthetic test driver has both keys to exercise the protocol. It cannot demonstrate real organizational separation.

## Compare normal use with a missed appointment

Run `npm run --silent reserve:compare`. The command creates independent local gateway and ledger processes for each arm in 16 matched pairs. Each replay stays inside one rolling window. It uses real HTTP writes, the same core references and the same ordered sensitive demand. Ground-truth labels stay in the driver. The command checks every response against committed records and the final gateway totals. Controller and detector processes are intentionally absent to isolate local admission. The hold case starts from a direct executor command and the manual case uses a signed takeover.

| Scenario across four domains | Ordinary admission | With reservations |
| --- | ---: | ---: |
| Core work across all scenarios | 156 of 156 | 156 of 156 |
| Planned jobs arriving after pressure | 0 of 4 | 4 of 4 |
| Other legitimate jobs when the planned jobs never arrive | 31 of 31 | 27 of 31 |
| Sensitive commits under an incident hold | 0 | 0 |
| Sensitive commits under manual control | 0 | 0 |

During pressure the planned jobs displace 25 member rows, 12,500 refund cents, 50 recipients and 2 external copies of synthetic risky demand. Each domain still consumes its original window ceiling. Do not add those native units. In the absence scenario the same reserved shares stay idle. The experiment intentionally fills available capacity, so it cannot estimate the prevalence or economic value of these outcomes. This is a separate workload from [sustained disruption](resilience.md).

## Use the local CLI

For an existing synthetic reference, start the selected local scope with `--reserve`. Grant a named client with `npm run operator -- grant-client desk-operator desk-F06 600`. The following example assumes a statement named `case-17` and an independent ledger receipt, each with zero external copies so far. It requests capacity for two copies. Verify the exact intended job and both numbers independently. Replace `ID` with the ID returned by preparation.

```sh
npm run reserve -- prepare desk-operator desk-F06 case-17 schedule-17 2
npm run reserve -- inspect ID
npm run reserve -- security ID desk-operator desk-F06 case-17 schedule-17 0 2
npm run reserve -- owner ID desk-operator desk-F06 case-17 schedule-17 0 2
npm run reserve -- book ID
npm run reserve -- execute ID
```

In the prepare command omit quantity for payments and social accounts. Those amounts come from the original reference. Each signing command ends in the verified anchor units and planned volume. The CLI checks gateway and ledger independently and stores the exact submission privately before sending it. If the response is lost, retry `book ID` or `execute ID` with the same ID and files. An unconfirmed outcome needs investigation before issuing a different request. A shared local directory is suitable only for simulated role separation.

## Reproduce the boundary checks

Run `node --test tests/reservations.test.ts tests/reserve-cli.test.ts` after `npm ci --ignore-scripts`. Tests include mismatched receipts, wrong reviewers, identity expiry, replay under concurrency, holds and handback, revocation, temporary reductions and a restart while issuance is disabled. The tests use a controlled clock for exact expiration boundaries.
