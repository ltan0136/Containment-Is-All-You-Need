import { z } from 'zod';
import type { Review, Reviewer } from './review.ts';

// The registry is deployment configuration. A signal cannot supply a new enforcement target.
export const profiles = {
  retail: { core: 'checkout', risk: 'export_members', unit: 'cents', rule: '120101' },
  payments: { core: 'collect', risk: 'batch_refund', unit: 'cents', rule: '120102' },
  social: { core: 'publish', risk: 'broadcast', unit: 'recipients', rule: '120103' },
  logistics: { core: 'receive_stock', risk: 'dispatch_parcels', unit: 'parcels', rule: '120105' },
  bank: { core: 'statement', risk: 'export_report', unit: 'external_copies', rule: '120104' },
} as const;
const original = {
  'store-A17': profiles.retail,
  'store-B03': profiles.retail,
  'merchant-M21': profiles.payments,
  'merchant-M42': profiles.payments,
  'account-U08': profiles.social,
  'account-U91': profiles.social,
  'desk-F06': profiles.bank,
  'desk-F11': profiles.bank,
} as const;
// Preserve the original matched workload even as new operating profiles are enrolled.
export const comparisonScopes = Object.keys(original) as (keyof typeof original)[];
export const depots = ['depot-L01', 'depot-L02'] as const;
export const depot = z.enum(depots);
export type Depot = z.infer<typeof depot>;
export const scopes = {
  ...original,
  'depot-L01': profiles.logistics,
  'depot-L02': profiles.logistics,
} as const;
export const scope = z.enum(Object.keys(scopes) as [keyof typeof scopes, ...(keyof typeof scopes)[]]);
export type Scope = z.infer<typeof scope>;
export const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
export const id = z.uuid();
const count = z.number().int().min(0).max(1_000_000_000);
const action = z.string().regex(/^[a-z_]{2,40}$/);
const base = { scope, ref: key };
export const receipt = z.strictObject({ ...base, units: count });
export const ticket = z.string().regex(/^ADJ-[A-Z0-9]{4,32}$/);
export const adjustment = z
  .strictObject({
    ...base,
    incidentId: id,
    ticket,
    originalUnits: count,
    delta: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  })
  .refine(
    (a) =>
      scopes[a.scope].unit === 'cents' &&
      a.delta !== 0 &&
      a.originalUnits + a.delta > 0 &&
      a.originalUnits + a.delta <= 1_000_000_000,
  );
export type Adjustment = z.infer<typeof adjustment>;
export type Receipt = z.infer<typeof receipt>;
export const operation = z
  .strictObject({
    ...base,
    action,
    requestId: key,
    units: count.optional(),
    quantity: count.positive().optional(),
  })
  .refine((o) => {
    const p = scopes[o.scope];
    if (p.risk === 'dispatch_parcels')
      return o.action === p.risk
        ? o.units === undefined && o.quantity !== undefined
        : o.action === p.core &&
            o.quantity === undefined &&
            o.units !== undefined &&
            o.units > 0 &&
            o.units <= 1000;
    if (o.action === p.risk)
      return (
        o.units === undefined &&
        (o.quantity === undefined || p.risk === 'export_members' || p.risk === 'export_report')
      );
    return (
      o.action === p.core &&
      o.quantity === undefined &&
      o.units !== undefined &&
      (p.unit !== 'cents' || o.units > 0)
    );
  }, 'Unexpected action or units for this scope');
export type Operation = z.infer<typeof operation>;
export const hold = z
  .strictObject({ id, scope, action })
  .refine((x) => scopes[x.scope].risk === x.action);
export type Hold = z.infer<typeof hold>;
export const readback = z.strictObject({
  id,
  scope,
  action,
  released: z.boolean(),
  remaining: z.number().int().nonnegative(),
});
export const alert = z.strictObject({
  id: key,
  rule: z.strictObject({ id: z.string().regex(/^\d{6}$/), level: z.number().int().min(0).max(16) }),
  data: z.strictObject({ ...base, action }),
});
export type Alert = z.infer<typeof alert>;
export const journal = z
  .array(
    z.strictObject({
      ...base,
      action,
      seq: z.number().int().positive(),
      at: z.number().int().positive(),
    }),
  )
  .max(100);
export const roles = [
  'continuity',
  'wazuh',
  'otel',
  'analyst',
  'proposer',
  'guardian',
  'journal',
  'receipt_reader',
  'inspector',
  'client',
  'accounting',
  'courier',
  'recipient',
  'detector',
  'executor',
  'release',
  'registrar',
  'observer',
  'security',
  'owner',
] as const;
export type Role = (typeof roles)[number];
export type Tokens = Partial<Record<Role, string>>;
export const states = [
  'queued',
  'checking',
  'waiting',
  'review',
  'approved',
  'releasing',
  'closed',
  'conflict',
] as const;
export type State = (typeof states)[number];
export interface Incident extends Hold {
  ref: string;
  alertId: string;
  state: State;
  version: number;
  approvals: ('security' | 'owner')[];
  review?: Review;
  trialFailure?: 'unverified_witness' | 'gateway_rejected' | 'invalid_readback';
  signatures?: Partial<Record<Reviewer, string>>;
  signalCount?: number;
  expected: number | null;
  actual: number | null;
  adjustment?: Adjustment;
  deadline: number | null;
  created: number;
  updated: number;
  attempts: number;
  reason: string;
  due: number;
}
export type Service = 'gateway' | 'ledger' | 'control' | 'detector';
export interface Config {
  network?: 'compose';
  autonomy?: Scope;
  reserve?: Scope;
  delivery?: Scope[];
  dir: string;
  ports: Record<Exclude<Service, 'detector'>, number>;
  tokens: Tokens;
  reviewKeys: Record<Reviewer, string>;
  witnessKey: string;
  interval: number;
  timeout: number;
  approvalMs: number;
}
export type Peer = keyof Config['ports'];
