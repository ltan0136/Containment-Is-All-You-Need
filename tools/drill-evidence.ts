import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { audienceHash, intent } from '../src/delivery-proof.ts';
import { confirmation, observation, type Summary } from '../src/delivery-receipt.ts';
import { custody, type Observed, observed, shipment } from '../src/logistics/proof.ts';
import { bundle } from './outcomes.ts';

// Only the existing synthetic drills call this adapter, after stopping the
// writers. Aliases preserve equality inside one batch, never across batches.
function project(gateway: DatabaseSync, ledger: DatabaseSync, source: 'distributions' | 'parcels') {
  const labels = new Map<string, string>();
  function alias(field: string, value: unknown) {
    if (typeof value !== 'string' || !value) throw Error('Missing synthetic key');
    const key = `${field}/${value}`;
    let token = labels.get(key);
    if (!token) {
      token =
        field === 'shipment'
          ? randomUUID()
          : randomBytes(field === 'dispatch' ? 16 : 32).toString('hex');
      labels.set(key, token);
    }
    return token;
  }
  function job(r: { scope: unknown; ref: unknown; requestId: unknown }) {
    return { scope: r.scope, ref: alias('ref', r.ref), requestId: alias('request', r.requestId) };
  }
  const distribution = (r: Summary) => ({
    ...job(r),
    dispatchId: alias('dispatch', r.dispatchId),
    revision: r.revision,
    content: alias('content', r.content),
    audience: alias('audience', r.audience),
    step: r.step,
    observed: r.observed,
    final: r.final,
  });
  const tracking = (value: unknown) => alias('shipment', value);
  const scan = (r: Observed) => ({
    tracking: tracking(r.tracking),
    stage: r.stage,
    manifestHash: alias('manifest', r.manifestHash),
  });
  const intents: unknown[] = [];
  const commits: unknown[] = [];
  const receipts: unknown[] = [];
  if (source === 'distributions') {
    const records =
      gateway.prepare(`SELECT o.scope,o.ref,o.requestId,o.exposure,d.intent,s.dispatchId,s.status,s.proof
      FROM operations o JOIN delivery_scopes e ON e.scope=o.scope AND o.seq>e.afterSeq
      LEFT JOIN deliveries d ON d.seq=o.seq LEFT JOIN delivery_status s ON s.seq=o.seq
      WHERE o.units IS NULL ORDER BY o.scope,o.seq`);
    for (const row of records.iterate()) {
      const d = intent.parse(JSON.parse(String(row.intent)));
      intents.push({
        job: job(d.job),
        size: d.size,
        content: alias('content', d.content),
        revision: d.revision,
        audience: alias('audience', d.audience),
      });
      commits.push({
        job: job({ scope: row.scope, ref: row.ref, requestId: row.requestId }),
        size: row.exposure,
        dispatchId: alias('dispatch', row.dispatchId),
        status: row.status,
        applied:
          row.proof === null
            ? null
            : distribution(confirmation.parse(JSON.parse(String(row.proof))).summary),
      });
    }
    for (const row of ledger
      .prepare('SELECT dispatchId,step,document FROM delivery_observations ORDER BY rowid')
      .iterate()) {
      const { recipients, ...r } = observation.parse(JSON.parse(String(row.document)));
      if (row.dispatchId !== r.dispatchId || row.step !== r.step) throw Error('Invalid evidence key');
      receipts.push(
        distribution({ ...r, observed: recipients.length, audience: audienceHash(recipients) }),
      );
    }
  } else {
    const records =
      gateway.prepare(`SELECT o.scope,o.ref,o.requestId,o.exposure,s.tracking,s.status,s.terms,s.pickup,s.delivery
      FROM operations o LEFT JOIN shipments s ON s.seq=o.seq
      WHERE o.action='dispatch_parcels' ORDER BY o.scope,o.seq`);
    const applied = (raw: unknown) =>
      raw === null ? null : scan(custody.parse(JSON.parse(String(raw))).observed);
    for (const row of records.iterate()) {
      const s = shipment.parse(JSON.parse(String(row.terms)));
      intents.push({
        job: job(s.job),
        size: s.job.quantity,
        manifestHash: alias('manifest', s.manifestHash),
      });
      commits.push({
        job: job({ scope: row.scope, ref: row.ref, requestId: row.requestId }),
        size: row.exposure,
        tracking: tracking(row.tracking),
        status: row.status,
        pickup: applied(row.pickup),
        delivery: applied(row.delivery),
      });
    }
    for (const row of ledger
      .prepare('SELECT tracking,stage,manifestHash FROM parcel_scans ORDER BY rowid')
      .iterate()) {
      receipts.push(scan(observed.parse(row)));
    }
  }
  return bundle.parse({ schema: 1, synthetic: true, intents, commits, receipts });
}

export function drillEvidence(dir: string, source: 'distributions' | 'parcels') {
  using gateway = new DatabaseSync(join(dir, 'gateway.sqlite'), { readOnly: true });
  using ledger = new DatabaseSync(join(dir, 'ledger.sqlite'), { readOnly: true });
  return project(gateway, ledger, source);
}
