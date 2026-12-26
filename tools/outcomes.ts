import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { limits } from '../src/admission.ts';
import { depot, id, scopes } from '../src/contracts.ts';
import { deliveryScope } from '../src/delivery-proof.ts';
import { dispatchId, summary } from '../src/delivery-receipt.ts';
import { resultOf } from '../src/delivery-status.ts';
import { observed } from '../src/logistics/proof.ts';

// Only opaque, synthetic joins cross the boundary. No enrollment, payloads,
// recipient lists, addresses, signatures or repair commands belong here.
const opaque = z.string().regex(/^[0-9a-f]{64}$/);
const site = z.union([deliveryScope, depot]);
type Site = z.infer<typeof site>;
const identity = { ref: opaque, requestId: opaque };
const deliveryJob = z.strictObject({ scope: deliveryScope, ...identity });
const parcelJob = z.strictObject({ scope: depot, ...identity });
const size = z.number().int().positive();
const withinLimit = (x: { job: { scope: Site }; size: number }) =>
  x.size <= limits[scopes[x.job.scope].risk].single;
const intent = z
  .union([
    z.strictObject({
      job: deliveryJob,
      size,
      revision: summary.shape.revision,
      content: opaque,
      audience: opaque,
    }),
    z.strictObject({ job: parcelJob, size, manifestHash: opaque }),
  ])
  .refine(withinLimit);
const deliveryReceipt = summary.extend(identity);
const receipt = z.union([deliveryReceipt, observed]);
export type Receipt = z.infer<typeof receipt>;
type Intent = z.infer<typeof intent>;
const commit = z
  .union([
    z.strictObject({
      job: deliveryJob,
      size,
      dispatchId,
      status: z.enum(['awaiting', 'partial', 'confirmed', 'conflict']),
      applied: deliveryReceipt.nullable(),
    }),
    z.strictObject({
      job: parcelJob,
      size,
      tracking: id,
      status: z.enum(['staged', 'transit', 'delivered', 'disputed']),
      pickup: observed.nullable(),
      delivery: observed.nullable(),
    }),
  ])
  .refine(withinLimit);
type Commit = z.infer<typeof commit>;

export const bundle = z
  .strictObject({
    schema: z.literal(1),
    synthetic: z.literal(true),
    intents: z.array(intent).max(2048),
    commits: z.array(commit).max(2048),
    receipts: z.array(receipt).max(4096),
  })
  .refine((b) => b.intents.length + b.commits.length + b.receipts.length > 0);
export type Bundle = z.infer<typeof bundle>;

type Check = 'missing' | 'partial' | 'matched' | 'conflict' | 'incomplete';
type Result = Check | 'unpaired';
type Rows = Map<number, Receipt>;
const keyOf = (x: Intent | Commit) => `${x.job.scope}/${x.job.requestId}`;
const link = (x: Commit | Receipt) => ('dispatchId' in x ? x.dispatchId : x.tracking);
const step = (r: Receipt) => ('step' in r ? r.step : r.stage === 'pickup' ? 1 : 2);

function insert<K, T>(rows: Map<K, T>, key: K, value: T) {
  const previous = rows.get(key);
  if (previous === undefined) {
    rows.set(key, value);
    return 0;
  }
  if (!isDeepStrictEqual(previous, value)) throw Error('Ambiguous evidence');
  return 1;
}

function inspectDelivery(expected: Extract<Intent, { content: string }>, history: Rows): Check {
  // Check every cumulative step. The latest alone cannot prove that the
  // report was complete or that an earlier contradiction disappeared.
  let count = 0;
  let audience: string | undefined;
  let final = false;
  let gap = false;
  let next = 1;
  for (const [index, r] of [...history].sort(([a], [b]) => a - b)) {
    if (
      !('dispatchId' in r) ||
      final ||
      r.observed < count ||
      (r.observed === count && (!r.final || (audience !== undefined && r.audience !== audience))) ||
      resultOf(expected, r) === 'conflict'
    )
      return 'conflict';
    if (index !== next) gap = true;
    count = r.observed;
    audience = r.audience;
    final = r.final;
    next = index + 1;
  }
  return gap ? 'incomplete' : final ? 'matched' : 'partial';
}

function inspectParcel(expected: Extract<Intent, { manifestHash: string }>, history: Rows): Check {
  for (const r of history.values()) {
    if (!('tracking' in r) || r.manifestHash !== expected.manifestHash) return 'conflict';
  }
  if (!history.has(1)) return 'incomplete';
  return history.has(2) ? 'matched' : 'partial';
}

function evidence(plan: Intent | undefined, commit: Commit, history: Rows): Result {
  if (!plan) return 'unpaired';
  if (plan.job.ref !== commit.job.ref || plan.size !== commit.size) return 'conflict';
  if (!history.size) return 'missing';
  return 'content' in plan ? inspectDelivery(plan, history) : inspectParcel(plan, history);
}

// The independent ledger may have advanced while the gateway was stopped.
// A match in the ledger alone cannot establish that the gateway applied it.
function supported(plan: Intent | undefined, commit: Commit, history: Rows) {
  const retained = (r: Receipt) =>
    link(r) === link(commit) && isDeepStrictEqual(history.get(step(r)), r);
  if ('dispatchId' in commit) {
    // The gateway retains just the latest cumulative proof. Earlier observations
    // are required in the independent history, never in the local status row.
    const r = commit.applied;
    if (!r) return commit.status === 'awaiting';
    return !!plan && 'content' in plan && retained(r) && resultOf(plan, r) === commit.status;
  }
  const { pickup, delivery, status } = commit;
  if (!pickup) return !delivery && status === 'staged';
  if (!plan || !('manifestHash' in plan) || pickup.stage !== 'pickup' || !retained(pickup))
    return false;
  if (pickup.manifestHash !== plan.manifestHash) return !delivery && status === 'disputed';
  if (!delivery) return status === 'transit';
  return (
    delivery.stage === 'delivery' &&
    retained(delivery) &&
    status === (delivery.manifestHash === plan.manifestHash ? 'delivered' : 'disputed')
  );
}

function bucket(scope: Site) {
  return {
    scope,
    unit: limits[scopes[scope].risk].unit,
    intentsWithoutCommit: 0,
    committed: 0,
    charged: 0,
    ledger: { missing: 0, partial: 0, matched: 0, incomplete: 0, conflict: 0, unpaired: 0 },
    unsupportedLocal: 0,
    awaitingImport: 0,
    outcomes: {
      confirmed: { jobs: 0, units: 0 },
      pending: { jobs: 0, units: 0 },
      disputed: { jobs: 0, units: 0 },
    },
  };
}
export function reconcile(input: unknown) {
  const parsed = bundle.parse(input);
  const plans = new Map<string, Intent>();
  const writes = new Map<string, Commit>();
  const ledger = new Map<string, Rows>();
  const duplicates = { intents: 0, commits: 0, receipts: 0 };
  const byScope = new Map<Site, ReturnType<typeof bucket>>();
  const owners = new Map<string, string>();
  function group(name: Site) {
    const row = byScope.get(name) ?? bucket(name);
    byScope.set(name, row);
    return row;
  }
  for (const item of parsed.intents) {
    duplicates.intents += insert(plans, keyOf(item), item);
  }
  for (const item of parsed.commits) {
    duplicates.commits += insert(writes, keyOf(item), item);
    insert(owners, link(item), keyOf(item));
  }
  for (const r of parsed.receipts) {
    const rows = ledger.get(link(r)) ?? new Map<number, Receipt>();
    duplicates.receipts += insert(rows, step(r), r);
    ledger.set(link(r), rows);
  }
  for (const [key, item] of plans) {
    if (!writes.has(key)) group(item.job.scope).intentsWithoutCommit++;
  }
  for (const [key, item] of writes) {
    const row = group(item.job.scope);
    row.committed++;
    row.charged += item.size;
    const history = ledger.get(link(item)) ?? new Map<number, Receipt>();
    const plan = plans.get(key);
    const verdict = evidence(plan, item, history);
    row.ledger[verdict]++;
    const consistent = supported(plan, item, history);
    const confirmed = item.status === 'confirmed' || item.status === 'delivered';
    const disputed = item.status === 'conflict' || item.status === 'disputed';
    if (!consistent) row.unsupportedLocal++;
    if (verdict === 'matched' && consistent && !confirmed && !disputed) row.awaitingImport++;
    const result =
      verdict === 'conflict' || disputed
        ? 'disputed'
        : verdict === 'matched' && consistent && confirmed
          ? 'confirmed'
          : 'pending';
    row.outcomes[result].jobs++;
    row.outcomes[result].units += item.size;
  }
  const orphanReceipts = [...ledger].reduce((n, [k, rows]) => n + (owners.has(k) ? 0 : rows.size), 0);
  return {
    schema: 1,
    synthetic: true,
    mode: 'offline',
    duplicates,
    orphanReceipts,
    scopes: [...byScope.values()].sort((a, b) => (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0)),
  };
}
