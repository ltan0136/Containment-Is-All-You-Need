import { z } from 'zod';
import { type Alert, key, scopes } from '../contracts.ts';
import { Problem } from '../http.ts';

const attrs = z
  .array(z.object({ key: z.string().max(128), value: z.object({ stringValue: z.string().max(128) }) }))
  .max(16);
const envelope = z.object({
  resourceLogs: z
    .array(
      z.object({
        resource: z.object({ attributes: attrs }),
        scopeLogs: z
          .array(
            z.object({
              logRecords: z
                .array(
                  z.object({
                    timeUnixNano: z.string().regex(/^\d{19}$/),
                    severityNumber: z.number().int().min(17).max(24),
                    attributes: attrs,
                  }),
                )
                .length(1),
            }),
          )
          .length(1),
      }),
    )
    .length(1),
});
function field(values: z.infer<typeof attrs>, name: string) {
  const matches = values.filter((a) => a.key === name);
  if (matches.length !== 1) throw new Problem(422, 'ambiguous_attribute');
  return matches[0].value.stringValue;
}
export function normalizeLog(raw: unknown, now = Date.now()): Alert {
  const [batch] = envelope.parse(raw).resourceLogs;
  const [record] = batch.scopeLogs[0].logRecords;
  const at = Number(BigInt(record.timeUnixNano) / 1000000n);
  if (now - at > 300_000 || at - now > 30_000) throw new Problem(422, 'outside_time_window');
  if (
    field(batch.resource.attributes, 'service.name') !== 'outlet-a17' ||
    field(record.attributes, 'event.name') !== 'member_export_review'
  )
    throw new Problem(422, 'unregistered_event');
  const scope = 'store-A17';
  const p = scopes[scope];
  const event = key.max(64).parse(field(record.attributes, 'event.id'));
  const ref = key.parse(field(record.attributes, 'boundary.ref'));
  return {
    id: `ot-a17-${event}`,
    rule: { id: p.rule, level: 12 },
    data: { scope, action: p.risk, ref },
  };
}
