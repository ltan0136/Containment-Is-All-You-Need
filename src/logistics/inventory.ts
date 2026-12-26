import type { DatabaseSync } from 'node:sqlite';
import type { Depot } from '../contracts.ts';
import { inventory } from './proof.ts';

export const warehouseUpgrade = `
CREATE TABLE shipments(
 seq INTEGER PRIMARY KEY REFERENCES operations(seq), scope TEXT NOT NULL, ref TEXT NOT NULL,
 requestId TEXT NOT NULL, tracking TEXT UNIQUE NOT NULL, principal TEXT NOT NULL REFERENCES clients(principal),
 status TEXT NOT NULL CHECK(status IN ('staged','transit','delivered','disputed')),
 carrier TEXT NOT NULL,destination TEXT NOT NULL,
 terms TEXT NOT NULL,proofHash TEXT NOT NULL, pickup TEXT, delivery TEXT,
 UNIQUE(scope,requestId)
) STRICT;
CREATE INDEX lot_movements ON shipments(scope,ref);
CREATE TABLE parcel_labels(
 label TEXT PRIMARY KEY, seq INTEGER NOT NULL REFERENCES shipments(seq)
) STRICT;
CREATE INDEX shipped_labels ON parcel_labels(seq);
`;

// A disputed parcel remains charged against its original lot. No receipt
// changes the amount that left stock or creates a second dispatch.
export function stockReader(db: DatabaseSync) {
  function statement(one: boolean) {
    return db.prepare(`SELECT
 coalesce(sum(o.units),0) AS received,
 coalesce(sum(o.units),0)-coalesce(sum(o.exposure),0) AS onHand,
 coalesce(sum(o.exposure) FILTER(WHERE s.status='staged'),0) AS staged,
 coalesce(sum(o.exposure) FILTER(WHERE s.status='transit'),0) AS transit,
 coalesce(sum(o.exposure) FILTER(WHERE s.status='delivered'),0) AS delivered,
 coalesce(sum(o.exposure) FILTER(WHERE s.status='disputed'),0) AS disputed
 FROM operations o LEFT JOIN shipments s ON s.seq=o.seq
 WHERE o.scope=?${one ? ' AND o.ref=?' : ''}`);
  }
  const overview = statement(false);
  const lot = statement(true);
  return (name: Depot, ref?: string) =>
    inventory.parse(ref === undefined ? overview.get(name) : lot.get(name, ref));
}
