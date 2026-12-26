# Operator control without the controller

Use the direct gateway route when the controller is unreachable or its recommendations are no longer trusted. The gateway, its local state and independent credentials must still be trusted. A separate gateway credential and security signature can put **one scope** in manual mode. The controller, detector and proposal runner receive no guardian credential. Gateway schema v8 persists the order and its monotonically increasing generation.

## Local exercise

Start the local stack. Use an existing synthetic checkout with a matching ledger receipt. Substitute its reference for `SALE_REF`. The commands below use a fresh scope with generation 0.

```sh
npm run safety -- status store-A17
npm run safety -- freeze store-A17 0
npm run safety -- status store-A17
npm run safety -- prepare store-A17 SALE_REF
```

Verify the status directly at the gateway. During manual mode the selected sensitive operation is denied. Previously committed requests still replay their original receipts. Core operations, unrelated scopes and the existing exposure limits keep their original behavior. New holds, proposals, trials and releases for the frozen scope cannot take effect. Central work may stay queued. Manual mode does not expire on a timer or restart.

Before handing control back, separately assess the controller, identity grants, pending events, time source and integrity of each service. If any remain suspect, keep manual mode active. Review the prepared facts, including the current session `id`, business reference, scope, unit, exposure, open holds and deadline. Each role must verify the facts independently. Use the returned `id`, `deadline` and `exposure` values in the following commands.

```sh
npm run safety -- security store-A17 ID DEADLINE EXPOSURE
npm run safety -- owner store-A17 ID DEADLINE EXPOSURE
npm run safety -- resume store-A17 ID DEADLINE
npm run safety -- status store-A17
```

The local exercise stores one draft and two signatures under `.guard/`. Keep these files private. The single-account CLI demonstrates the protocol. Actual separation requires independent key custody. A stale draft requires fresh preparation and signatures. An ambiguous response requires direct readback before any new order.

## Safety properties

* Returning control requires the same session and generation, both role signatures, a fresh independent ledger match and a gateway rollback-only trial. The gateway compares the signed data to its own current state and checks ordinary denial before ending manual mode.
* Entering and leaving each advance the generation. Replayed commands acknowledge their original session without repeating its effect. A release or trial authorized before takeover cannot execute in the new generation. The controller must obtain new review facts. Existing holds and cumulative budgets survive.
* A successful return only restores the normal admission path. Other holds, pending work and exhausted budgets can still block a request. The return proof cannot release an incident.
* This channel depends on gateway availability. It cannot repair an untrusted gateway, host administrator or stolen reviewer keys. A matching receipt alone cannot prove a controller is safe. The human decision remains explicit.

Run `node --test tests/safety.test.ts` to exercise the direct channel during outages, restart, conflicting commands, repeated authorization and stale release delivery.
