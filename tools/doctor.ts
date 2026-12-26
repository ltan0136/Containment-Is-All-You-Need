import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { admission, exposureOf, jobLimits, limits } from '../src/admission.ts';
import { capabilities } from '../src/cluster.ts';
import {
  type Alert,
  alert,
  depot,
  type Incident,
  operation,
  roles,
  scope,
  scopes,
  states,
} from '../src/contracts.ts';
import { audienceHash, intent, source } from '../src/delivery-proof.ts';
import { authenticReceipt, confirmation, dispatchId, observation } from '../src/delivery-receipt.ts';
import { deliveryCounts, resultOf } from '../src/delivery-status.ts';
import { stockReader } from '../src/logistics/inventory.ts';
import { reservationCap } from '../src/reservation-proof.ts';
import { reservationReader } from '../src/reservations.ts';
import { freezeCommand, returnCommand, safetyReader } from '../src/safety.ts';
import { checkShipments } from './inspect-shipments.ts';
import { inspectCopy, requireState, StateError, type Stores, schemas } from './stopped-state.ts';

function holds({ gateway, control }: Stores) {
  const lookup = gateway.prepare('SELECT * FROM holds WHERE id=?');
  let confirmed = 0;
  let queued = 0;
  let releasing = 0;
  for (const row of control.prepare('SELECT id,state,snapshot,version FROM incidents').iterate()) {
    const x = JSON.parse(String(row.snapshot)) as Incident;
    requireState(
      x.id === row.id &&
        states.includes(x.state) &&
        x.state === row.state &&
        x.version === row.version &&
        scope.safeParse(x.scope).success &&
        scopes[x.scope].risk === x.action,
      'incident_snapshot',
    );
    const held = lookup.get(x.id);
    if (x.state === 'queued') queued++;
    if (x.state === 'releasing') releasing++;
    if (!held && x.state === 'queued') continue;
    requireState(
      held &&
        held.scope === x.scope &&
        held.action === x.action &&
        (held.anchor === null || held.anchor === x.ref) &&
        (held.released === 0 || held.released === 1) &&
        (x.state === 'releasing' || (x.state === 'closed') === (held.released === 1)),
      'hold_mismatch',
    );
    confirmed++;
  }
  requireState(
    confirmed === gateway.prepare('SELECT count(*) AS n FROM holds').get()?.n,
    'orphan_hold',
  );
  return { queued, releasing };
}

function takeovers({ gateway }: Stores) {
  const next = new Map<string, number>();
  for (const row of gateway.prepare('SELECT * FROM takeovers ORDER BY scope,generation').iterate()) {
    const entry = freezeCommand.parse(JSON.parse(String(row.entry)));
    const x = entry.order;
    requireState(
      row.id === x.id &&
        row.scope === x.scope &&
        row.generation === x.generation + 1 &&
        x.generation === (next.get(x.scope) ?? 0),
      'takeover_sequence',
    );
    if (row.closed === null) {
      requireState(row.settlement === null, 'takeover_unfinished');
      next.set(x.scope, -1);
    } else {
      const r = returnCommand.parse(JSON.parse(String(row.settlement))).approval.review;
      requireState(
        r.id === row.id &&
          r.scope === row.scope &&
          r.purpose === 'resume' &&
          r.generation === row.generation,
        'takeover_settlement',
      );
      next.set(x.scope, x.generation + 2);
    }
  }
}

function checkReceipts(stores: Stores, witnessKey: string) {
  const lookup = stores.ledger.prepare(
    'SELECT document FROM delivery_observations WHERE dispatchId=? AND step=?',
  );
  const rows = stores.gateway.prepare(
    'SELECT d.intent,s.* FROM deliveries d LEFT JOIN delivery_status s USING(seq)',
  );
  for (const row of rows.iterate()) {
    requireState(dispatchId.safeParse(row.dispatchId).success, 'delivery_status');
    if (row.status === 'awaiting' || row.proof === null) {
      requireState(row.status === 'awaiting' && row.proof === null, 'delivery_proof');
      continue;
    }
    const signed = confirmation.parse(JSON.parse(String(row.proof)));
    const r = signed.summary;
    const terms = intent.parse(JSON.parse(String(row.intent)));
    const saved = lookup.get(row.dispatchId, r.step);
    requireState(
      saved &&
        r.dispatchId === row.dispatchId &&
        authenticReceipt({ witnessKey }, signed) &&
        row.status === resultOf(terms, r),
      'delivery_proof',
    );
    const { recipients, ...fields } = observation.parse(JSON.parse(String(saved.document)));
    requireState(
      JSON.stringify({ ...fields, observed: recipients.length, audience: audienceHash(recipients) }) ===
        JSON.stringify(r),
      'delivery_observation',
    );
  }
}
function usage(stores: Stores, witnessKey: string) {
  checkReceipts(stores, witnessKey);
  checkShipments(stores, witnessKey);
  const stock = stockReader(stores.gateway);
  const distribution = deliveryCounts(stores.gateway);
  const enrolled = stores.gateway.prepare('SELECT 1 FROM delivery_scopes WHERE scope=?');
  takeovers(stores);
  const { gateway } = stores;
  const budget = admission(gateway);
  const state = safetyReader(gateway);
  const reservations = reservationReader(gateway);
  const sql = `SELECT job.*,base.units AS anchor,enrollment.afterSeq,
  d.intent,d.principal,d.ref AS deliveredRef,d.scope AS deliveredScope,d.requestId AS deliveredId,s.document
  FROM operations AS job
  LEFT JOIN delivery_scopes AS enrollment ON enrollment.scope=job.scope
  LEFT JOIN deliveries AS d ON d.seq=job.seq
  LEFT JOIN delivery_sources AS s ON s.scope=d.scope AND s.ref=d.ref
  LEFT JOIN operations AS base ON base.scope=job.scope AND base.ref=job.ref AND base.units IS NOT NULL AND base.seq<job.seq`;
  for (const row of gateway.prepare(sql).iterate()) {
    const o = operation.safeParse({
      scope: row.scope,
      ref: row.ref,
      requestId: row.requestId,
      action: row.action,
      units: row.units ?? undefined,
      quantity: row.quantity ?? undefined,
    });
    const protectedWrite =
      row.units === null && row.afterSeq !== null && Number(row.seq) > Number(row.afterSeq);
    requireState(protectedWrite === (row.intent !== null), 'delivery_coverage');
    let selected: number | undefined;
    if (protectedWrite) {
      const receipt = intent.parse(JSON.parse(String(row.intent)));
      const document = source.parse(JSON.parse(String(row.document)));
      requireState(
        receipt.job.scope === row.scope &&
          row.scope === row.deliveredScope &&
          receipt.job.ref === row.ref &&
          row.ref === row.deliveredRef &&
          receipt.job.requestId === row.requestId &&
          row.requestId === row.deliveredId &&
          receipt.job.action === row.action &&
          (receipt.job.quantity ?? null) === row.quantity &&
          receipt.principal === row.principal &&
          receipt.units === row.anchor &&
          document.scope === row.scope &&
          document.ref === row.ref &&
          document.content === receipt.content &&
          document.revision === receipt.revision &&
          receipt.size <= document.recipients.length,
        'delivery_record',
      );
      selected = receipt.size;
    }
    requireState(
      o.success &&
        (row.units === null
          ? row.anchor !== null && row.exposure === (selected ?? exposureOf(o.data, Number(row.anchor)))
          : row.exposure === null),
      'operation_volume',
    );
  }
  const active = gateway.prepare('SELECT count(*) AS n FROM holds WHERE scope=? AND released=0');
  return scope.options.map((name) => {
    const { action, usage } = budget.read(name, Date.now());
    const { manual, generation } = state(name);
    const reserved = reservations(name, Date.now());
    const cap = reservationCap(name);
    requireState(
      reserved.jobs <= cap.jobs &&
        reserved.volume <= cap.volume &&
        reserved.volume + Number(usage.volume) <= limits[action].total &&
        reserved.jobs + Number(usage.jobs) <= jobLimits.total &&
        (!reserved.jobs || (!manual && active.get(name)?.n === 0)),
      'reservation_totals',
    );
    requireState(
      Number(usage.jobs) <= jobLimits.total && Number(usage.volume) <= limits[action].total,
      'cumulative_limit',
    );
    return {
      scope: name,
      manual,
      generation,
      reserved,
      ...(action === 'dispatch_parcels' ? { inventory: stock(depot.parse(name)) } : {}),
      ...(enrolled.get(name) ? { delivery: distribution(name) } : {}),
      activeHolds: active.get(name)?.n,
      jobs: usage.jobs,
      volume: usage.volume,
      unit: limits[action].unit,
    };
  });
}

function journal({ gateway, detector }: Stores) {
  const last = Number(gateway.prepare('SELECT coalesce(max(seq),0) AS seq FROM operations').get()?.seq);
  const row = detector.prepare('SELECT count(*) AS n, max(cursor) AS pos FROM progress').get();
  const cursor = Number(row?.pos);
  const lookup = gateway.prepare('SELECT scope,ref,action FROM operations WHERE seq=?');
  requireState(
    row?.n === 1 && cursor >= 0 && cursor <= last && (!cursor || lookup.get(cursor)),
    'detector_cursor',
  );
  let pending = 0;
  for (const r of detector.prepare('SELECT seq,payload FROM pending').iterate()) {
    const saved = alert.safeParse(JSON.parse(String(r.payload)));
    const origin = lookup.get(r.seq);
    requireState(
      origin &&
        saved.success &&
        Number(r.seq) <= cursor &&
        saved.data.id === `journal-${r.seq}` &&
        saved.data.data.scope === origin.scope &&
        saved.data.data.ref === origin.ref &&
        saved.data.data.action === origin.action &&
        scopes[saved.data.data.scope].risk === origin.action &&
        saved.data.rule.id === scopes[saved.data.data.scope].rule &&
        saved.data.rule.level === 12,
      'pending_signal',
    );
    pending++;
  }
  return { last, cursor, pending };
}

export function inspectState(dir: string) {
  return inspectCopy(dir, (stores) => ({
    schemas,
    journal: journal(stores),
    transitions: holds(stores),
    scopes: usage(stores, JSON.parse(readFileSync(join(dir, 'enrollment.json'), 'utf8')).witnessKey),
    receipts: stores.ledger.prepare('SELECT count(*) AS n FROM statements').get()?.n,
  }));
}

export async function doctor(dir?: string) {
  const pinned = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim();
  const node = process.versions.node;
  const runtime = { node, pinned, exact: node === pinned, sqlite: process.versions.sqlite };
  let stage = 'runtime';
  try {
    const [major, minor] = node.split('.').map(Number);
    requireState(major === 24 && minor >= 14 && runtime.sqlite, 'runtime');
    stage = 'policy';
    const { allowed, policyHash } = await import('../src/control/policy.ts');
    for (const name of scope.options) {
      const p = scopes[name];
      const signal: Alert = {
        id: 'check',
        rule: { id: p.rule, level: 12 },
        data: { scope: name, ref: 'check', action: p.risk },
      };
      requireState(
        allowed('contain', 'detector', signal) &&
          !allowed('contain', 'client', signal) &&
          !allowed('contain', 'detector', { ...signal, data: { ...signal.data, action: p.core } }),
        'policy',
      );
    }
    requireState(
      roles.every((r) => Object.values(capabilities).some((list) => list.includes(r))) &&
        Object.entries(capabilities).every(
          ([service, list]) => list.includes('continuity') === (service === 'gateway'),
        ) &&
        !capabilities.detector.includes('release') &&
        !capabilities.detector.includes('executor') &&
        ['courier', 'recipient'].every((r) =>
          Object.entries(capabilities).every(
            ([name, list]) => list.some((role) => role === r) === (name === 'ledger'),
          ),
        ) &&
        !capabilities.control.includes('accounting') &&
        !capabilities.control.includes('guardian'),
      'capabilities',
    );
    stage = 'state';
    return {
      ok: true,
      runtime,
      policyHash,
      targets: scope.options.length,
      roles: roles.length,
      state: dir ? inspectState(dir) : null,
    };
  } catch (e) {
    return { ok: false, runtime, error: e instanceof StateError ? e.message : stage };
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (
    args.length &&
    (args.length !== 2 || args[0] !== '--state' || !args[1] || args[1].startsWith('-'))
  ) {
    console.error('Usage: npm run doctor -- [--state STOPPED_LOCAL_DIRECTORY]');
    process.exitCode = 2;
  } else {
    const report = await doctor(args.length ? resolve(args[1]) : undefined);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  }
}
