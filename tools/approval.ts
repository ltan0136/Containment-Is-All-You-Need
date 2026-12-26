import { z } from 'zod';
import { type Config, id, key, scope, ticket } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { type Reviewer, review, reviewers } from '../src/review.ts';
import { awaitIssuance, witnessed } from '../src/witness.ts';
import { vote } from './client.ts';

const count = z.number().int().nonnegative();
const candidate = z.object({
  id,
  scope,
  ref: key,
  action: z.string(),
  version: count,
  state: z.literal('review'),
  expected: count,
  actual: count,
  deadline: count,
  signalCount: count.optional(),
  adjustment: z.object({ ticket }).optional(),
  review,
  approvals: z.array(z.enum(reviewers)).max(1),
});

// Ask both services directly. The controller supplies the proposed review, never the amount
// the operator has independently confirmed or the credentials used for these checks.
export async function approveIncident(
  c: Config,
  role: Reviewer,
  incidentId: string,
  version: number,
  exposure: number,
) {
  const path = `/v1/incidents/${id.parse(incidentId)}`;
  const result = await call(c, 'control', role, path);
  const parsed = z.object({ x: candidate }).safeParse(result.data);
  if (result.status !== 200 || !parsed.success) throw Error('No open review for this incident');
  const { x } = parsed.data;
  const facts = x.review;
  if (
    x.id !== incidentId ||
    facts.id !== incidentId ||
    x.scope !== facts.scope ||
    x.action !== facts.action ||
    x.ref !== facts.ref ||
    facts.units !== x.expected ||
    x.actual !== x.expected ||
    x.approvals.includes(role) ||
    facts.revision + x.approvals.length !== x.version ||
    facts.deadline !== x.deadline ||
    facts.deadline <= Date.now() ||
    facts.deadline > Date.now() + c.approvalMs ||
    facts.signals !== (x.signalCount ?? 1) ||
    facts.ticket !== (x.adjustment?.ticket ?? null) ||
    facts.purpose !== undefined ||
    facts.activeHolds !== undefined ||
    x.version !== version ||
    exposure !== facts.exposure
  )
    throw Error('Inspect the current review and supply VERSION and independently verified scope total');
  const [gateway, ledger] = await Promise.all([
    call(c, 'gateway', 'inspector', '/v1/review-checks', facts),
    call(c, 'ledger', 'receipt_reader', '/v1/attestations', facts),
  ]);
  if (
    gateway.status !== 200 ||
    !z.strictObject({ matched: z.literal(true), id: z.literal(incidentId) }).safeParse(gateway.data)
      .success
  )
    throw Error('Gateway could not confirm this review');
  await awaitIssuance(ledger.data);
  if (ledger.status !== 200 || !witnessed(c, facts, ledger.data, Date.now()))
    throw Error('Ledger could not confirm this review');
  const response = await vote(c, x, role);
  const next = z
    .object({
      id: z.literal(incidentId),
      version: z.literal(version + 1),
      approvals: z.array(z.enum(reviewers)),
    })
    .safeParse(response.data);
  if (response.status !== 200 || !next.success || !next.data.approvals.includes(role))
    throw Error('Unconfirmed approval. Inspect the incident before retrying.');
  return next.data;
}
