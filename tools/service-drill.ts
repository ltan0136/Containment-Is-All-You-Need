import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { scope } from '../src/contracts.ts';
import { fixture } from '../tests/stack.ts';
import { type PartitionStudy, partition } from './partition.ts';
import { type JournalRow, scoreService } from './service-window.ts';

function milliseconds(value: string, min: number, max: number) {
  if (!/^(0|[1-9][0-9]*)$/.test(value) || +value < min || +value > max) throw Error('Invalid time');
  return +value;
}

function read(path: string, query: string, ...params: string[]) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(query).all(...params) as JournalRow[];
  } finally {
    db.close();
  }
}

async function rehearse(deadlineMs: number, delayMs: number) {
  const { lab, c, dispose } = fixture();
  const study: PartitionStudy = { delayMs, requests: new Map() };
  try {
    await lab.startAll();
    await lab.stop('detector');
    await lab.stop('control');
    await partition(lab, scope.options, study);
    const { stopped, ready } = study;
    assert.ok(stopped !== undefined && ready !== undefined);
    const asOf = performance.now();
    await lab.shutdown();
    const services = scope.options.map((name) => {
      const gateway = read(
        join(c.dir, 'gateway.sqlite'),
        'SELECT requestId,ref,units,action,seq FROM operations WHERE scope=?',
        name,
      );
      const outlet = read(
        join(c.dir, name, 'shop.sqlite'),
        'SELECT requestId,ref,quantity AS units,action,seq FROM receipts',
      );
      return scoreService(
        name,
        { stopped, ready, asOf, deadlineMs },
        {
          events: [...study.requests.values()].filter((t) => t.scope === name),
          gateway,
          outlet,
        },
      );
    });
    const status = services.some((s) => s.status === 'breach')
      ? 'breach'
      : services.some((s) => s.status === 'unknown')
        ? 'unknown'
        : 'met';
    return {
      schema: 1,
      synthetic: true,
      status,
      deadlineMs,
      extraWaitMs: delayMs,
      stopToReadyMs: Math.ceil(ready - stopped),
      stopToObservationMs: Math.ceil(asOf - stopped),
      totalPlanned: services.reduce((n, s) => n + s.planned, 0),
      totalOnTime: services.reduce((n, s) => n + s.onTime, 0),
      services,
    };
  } finally {
    await dispose();
  }
}

try {
  const { values } = parseArgs({
    options: {
      'deadline-ms': { type: 'string', default: '30000' },
      'outage-ms': { type: 'string', default: '0' },
    },
  });
  const deadline = milliseconds(values['deadline-ms'], 1, 300000);
  const delay = milliseconds(values['outage-ms'], 0, 5000);
  const report = await rehearse(deadline, delay);
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'met') process.exitCode = report.status === 'breach' ? 1 : 2;
} catch {
  console.error('Service drill unavailable. Check arguments and local lab. Outcome unknown.');
  process.exitCode = 2;
}
