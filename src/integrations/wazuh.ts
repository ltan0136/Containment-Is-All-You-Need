import { z } from 'zod';
import { alert, key, type Scope, scopes } from '../contracts.ts';
import { allowed } from '../control/policy.ts';
import { Problem } from '../http.ts';

// Local enrollment, never a scope or callback URL supplied by an event.
const agents: ReadonlyMap<string, Scope> = new Map([
  ['001', 'store-A17'],
  ['002', 'merchant-M21'],
  ['003', 'account-U08'],
  ['004', 'desk-F06'],
]);
const source = z.object({
  timestamp: z
    .string()
    .max(40)
    .transform((s) => s.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))
    .pipe(z.iso.datetime({ offset: true })),
  id: z.string().regex(/^\d{1,14}\.\d{1,20}$/),
  agent: z.object({ id: z.string().regex(/^\d{3}$/) }),
  rule: z.object({ id: z.string().regex(/^\d{6}$/), level: z.number().int().min(0).max(16) }),
  // The decoder adds this field. Unrelated event fields are dropped, including full_log.
  data: z.object({ boundary: z.strictObject({ ref: key }) }),
});
export function normalizeWazuh(raw: unknown) {
  const parsed = source.safeParse(raw);
  if (!parsed.success) throw new Problem(400, 'malformed');
  const event = parsed.data;
  const scope = agents.get(event.agent.id);
  if (!scope) throw new Problem(422, 'unknown_agent');
  const occurred = Date.parse(event.timestamp);
  if (!Number.isFinite(occurred)) throw new Problem(400, 'malformed');
  const signal = alert.parse({
    id: `wz-${event.agent.id}-${event.id.replace('.', '_')}`,
    data: { scope, ref: event.data.boundary.ref, action: scopes[scope].risk },
    rule: event.rule,
  });
  if (!allowed('contain', 'detector', signal)) throw new Problem(422, 'outside_policy');
  return { signal, occurred };
}
export function incoming(raw: unknown, now = Date.now()) {
  const { signal, occurred } = normalizeWazuh(raw);
  if (now - occurred > 300_000 || occurred - now > 30_000)
    throw new Problem(422, 'outside_time_window');
  return signal;
}
