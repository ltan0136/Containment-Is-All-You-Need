import { custody, manifest, packingList, shipment, verifiedCustody } from '../src/logistics/proof.ts';
import { requireState, type Stores } from './stopped-state.ts';

export function checkShipments({ gateway, ledger }: Stores, witnessKey: string) {
  const rows =
    gateway.prepare(`SELECT o.seq AS origin,o.scope AS site,o.ref AS lot,o.requestId AS request,
 o.action,o.quantity,o.exposure,s.* FROM operations o LEFT JOIN shipments s ON s.seq=o.seq
 WHERE o.action='dispatch_parcels' OR s.seq IS NOT NULL ORDER BY o.seq`);
  const labels = gateway.prepare('SELECT label FROM parcel_labels WHERE seq=? ORDER BY label');
  const received = gateway.prepare(
    'SELECT units FROM operations WHERE scope=? AND ref=? AND units IS NOT NULL',
  );
  const receipt = ledger.prepare('SELECT units FROM statements WHERE scope=? AND ref=?');
  const scan = ledger.prepare('SELECT manifestHash FROM parcel_scans WHERE tracking=? AND stage=?');
  const debits = new Map<string, number>();
  for (const row of rows.iterate()) {
    requireState(
      row.seq === row.origin &&
        row.action === 'dispatch_parcels' &&
        row.scope === row.site &&
        row.ref === row.lot &&
        row.requestId === row.request,
      'shipment_record',
    );
    const intent = shipment.parse(JSON.parse(String(row.terms)));
    const { job } = intent;
    const key = `${job.scope}/${job.ref}`;
    const before = debits.get(key) ?? 0;
    const contents = manifest.parse({
      scope: row.site,
      ref: row.lot,
      carrier: row.carrier,
      destination: row.destination,
      labels: labels.all(row.seq).map((l) => l.label),
    });
    requireState(
      job.scope === row.site &&
        job.ref === row.lot &&
        job.requestId === row.request &&
        job.quantity === row.exposure &&
        job.quantity === row.quantity &&
        intent.principal === row.principal &&
        intent.manifestHash === packingList(contents) &&
        job.quantity === contents.labels.length &&
        intent.units === received.get(row.site, row.lot)?.units &&
        intent.units === receipt.get(row.site, row.lot)?.units &&
        intent.onHand === intent.units - before,
      'shipment_manifest',
    );
    debits.set(key, before + job.quantity);
    let status = 'staged';
    for (const stage of ['pickup', 'delivery'] as const) {
      if (row[stage] === null) continue;
      const proof = custody.parse(JSON.parse(String(row[stage])));
      const r = proof.observed;
      requireState(
        status === (stage === 'pickup' ? 'staged' : 'transit') &&
          r.stage === stage &&
          r.tracking === row.tracking &&
          verifiedCustody({ witnessKey }, proof) &&
          scan.get(row.tracking, stage)?.manifestHash === r.manifestHash,
        'shipment_scan',
      );
      status =
        r.manifestHash !== intent.manifestHash
          ? 'disputed'
          : stage === 'pickup'
            ? 'transit'
            : 'delivered';
    }
    requireState(row.status === status, 'shipment_status');
  }
}
