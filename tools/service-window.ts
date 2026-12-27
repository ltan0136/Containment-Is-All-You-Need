import { type Scope, scopes } from '../src/contracts.ts';
import { objective } from '../src/objectives.ts';
import { deferredItems, type IntakeTiming } from './partition.ts';

export type JournalRow = {
  requestId: string;
  ref: string;
  units: number;
  action: string;
  seq: number;
};
export type Window = {
  stopped: number;
  ready: number;
  asOf: number;
  deadlineMs: number;
};
type Evidence = {
  events: IntakeTiming[];
  gateway: JournalRow[];
  outlet: JournalRow[];
};

export function scoreService(name: Scope, window: Window, evidence: Evidence) {
  const { stopped, ready, asOf, deadlineMs } = window;
  if (
    ![stopped, ready, asOf, deadlineMs].every(Number.isFinite) ||
    stopped < 0 ||
    ready < stopped ||
    asOf < ready ||
    !Number.isSafeInteger(deadlineMs) ||
    deadlineMs <= 0
  )
    throw Error('Invalid observation window');
  const expected = deferredItems(name);
  const known = new Set(expected.map((item) => item.requestId));
  const { events, gateway, outlet } = evidence;
  const unexpected = [...events, ...gateway, ...outlet].filter((r) => !known.has(r.requestId)).length;
  const counts = { onTime: 0, late: 0, conflict: 0, unknown: 0 };
  let due = 0,
    dueOnTime = 0,
    missingStart = 0,
    afterReadyLate = 0;
  let longestMs: number | null = null;
  let longestReplayMs: number | null = null;
  let oldestUnverifiedMs: number | null = null;
  for (const planned of expected) {
    const matches = (row: { requestId: string }) => row.requestId === planned.requestId;
    const times = events.filter(matches);
    const writes = gateway.filter(matches);
    const receipts = outlet.filter(matches);
    const t = times.length === 1 ? times[0] : undefined;
    if (
      t &&
      (!Number.isFinite(t.offered) ||
        t.offered < stopped ||
        t.offered > ready ||
        (t.confirmed !== undefined &&
          (!Number.isFinite(t.confirmed) || t.confirmed < ready || t.confirmed > asOf)))
    )
      throw Error('Invalid service timing');
    const isDue = !!t && asOf - t.offered >= deadlineMs;
    if (!t) missingStart++;
    if (isDue) due++;
    const rows = [...writes, ...receipts];
    const mismatched = rows.some(
      (r) =>
        r.ref !== planned.ref ||
        r.units !== planned.units ||
        r.action !== scopes[name].core ||
        !Number.isSafeInteger(r.seq) ||
        r.seq < 1 ||
        (t?.seq !== undefined && t.seq !== r.seq),
    );
    const contradictory =
      times.length > 1 ||
      writes.length > 1 ||
      receipts.length > 1 ||
      mismatched ||
      new Set(rows.map((r) => r.seq)).size > 1 ||
      !!(t && (t.scope !== name || t.ref !== planned.ref || t.units !== planned.units)) ||
      rows.some(
        (r) =>
          gateway.filter((x) => x.seq === r.seq).length > 1 ||
          outlet.filter((x) => x.seq === r.seq).length > 1,
      );
    if (contradictory) counts.conflict++;
    else if (
      !t ||
      t.confirmed === undefined ||
      t.seq === undefined ||
      !writes.length ||
      !receipts.length
    )
      counts.unknown++;
    else {
      const elapsed = Math.ceil(t.confirmed - t.offered);
      const replay = Math.ceil(t.confirmed - ready);
      longestMs = Math.max(longestMs ?? 0, elapsed);
      longestReplayMs = Math.max(longestReplayMs ?? 0, replay);
      if (replay > objective(name).maxSettlementMs) afterReadyLate++;
      if (elapsed <= deadlineMs) {
        counts.onTime++;
        if (isDue) dueOnTime++;
      } else counts.late++;
      continue;
    }
    if (t) oldestUnverifiedMs = Math.max(oldestUnverifiedMs ?? 0, Math.ceil(asOf - t.offered));
  }
  const reconciliation = unexpected + counts.conflict + counts.unknown;
  const status =
    unexpected || counts.conflict || counts.late || afterReadyLate
      ? 'breach'
      : counts.unknown
        ? 'unknown'
        : 'met';
  return {
    scope: name,
    service: scopes[name].core,
    status,
    planned: expected.length,
    ...counts,
    unexpected,
    due: missingStart ? null : due,
    dueOnTime: missingStart ? null : dueOnTime,
    dueOnTimeRate: missingStart || !due || reconciliation ? null : dueOnTime / due,
    longestVerifiedMs: longestMs,
    oldestUnverifiedMs,
    afterReady: {
      longestVerifiedMs: longestReplayMs,
      late: afterReadyLate,
      limitMs: objective(name).maxSettlementMs,
    },
    followUp: [
      ...(reconciliation ? ['reconciliation'] : []),
      ...(counts.late ? ['service-owner'] : []),
      ...(afterReadyLate ? ['recovery-operations'] : []),
    ],
  };
}
