import { type Adjustment, adjustment, type Config, type Incident } from '../contracts.ts';
import { call, Problem } from '../http.ts';
import { allowed } from './policy.ts';
import type { Repository } from './store.ts';

export async function readAdjustment(c: Config, ticket: string) {
  const r = await call(c, 'ledger', 'receipt_reader', `/v1/adjustments/${ticket}`);
  if (r.status === 404) throw new Problem(422, 'unknown_ticket');
  const parsed = adjustment.safeParse(r.data);
  if (r.status !== 200 || !parsed.success || parsed.data.ticket !== ticket)
    throw new Problem(503, 'ledger_unavailable');
  return parsed.data;
}
export function bound(x: Incident, a: Adjustment, original: number, expected: number) {
  return (
    a.incidentId === x.id &&
    a.ref === x.ref &&
    a.scope === x.scope &&
    a.originalUnits === original &&
    a.originalUnits + a.delta === expected
  );
}
export async function requestRecheck(
  c: Config,
  store: Repository,
  id: string,
  version: number,
  ticket?: string,
) {
  const { x, signal } = store.get(id);
  if (x.version !== version) throw new Problem(409, 'stale_version');
  if (!allowed('recheck', 'security', signal, x, false, ticket !== undefined))
    throw new Problem(409, 'recheck_not_allowed');
  let record = x.adjustment;
  if (ticket) {
    try {
      record = await readAdjustment(c, ticket);
    } catch (e) {
      if (e instanceof Problem) throw e;
      throw new Problem(503, 'ledger_unavailable');
    }
    if (
      x.adjustment ||
      x.actual === null ||
      x.expected === null ||
      !bound(x, record, x.actual, x.expected)
    )
      throw new Problem(422, 'unmatched_adjustment');
  }
  return store.change(
    x,
    { state: 'checking', approvals: [], deadline: null, adjustment: record },
    ticket ? 'adjustment_submitted' : 'trial_recheck_requested',
    'security',
  );
}
