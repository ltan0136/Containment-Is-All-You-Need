import { randomUUID } from 'node:crypto';
import { localConfig } from '../src/cluster.ts';
import { type Incident, id, scope, ticket } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { client, vote } from './client.ts';

const cfg = localConfig();
const [cmd, arg, extra, value] = process.argv.slice(2);
switch (cmd) {
  case 'budget': {
    const r = await call(cfg, 'gateway', 'executor', `/v1/budgets/${scope.parse(arg)}`);
    console.log(r.data);
    if (r.status !== 200) process.exitCode = 1;
    break;
  }
  case 'viewer':
    console.log(cfg.tokens.observer);
    break;
  case 'example': {
    const target = scope.parse(arg ?? 'store-A17');
    const ref = randomUUID();
    const c = client(
      cfg,
      target,
      ref,
      target.startsWith('desk') ? 0 : target.startsWith('account') ? 5 : 8640,
    );
    await c.burst();
    await c.record();
    const x = await c.find((i) => i.state === 'review');
    console.log(`${x.id}  ${x.scope}  ${x.action}  ${x.state}
Inspect the record before each approval:
npm run operator -- inspect ${x.id}
npm run operator -- security ${x.id} ${x.version}
npm run operator -- owner ${x.id} ${x.version + 1}`);
    break;
  }
  case 'list':
    console.table((await call(cfg, 'control', 'observer', '/v1/incidents')).data);
    break;
  case 'inspect':
    console.log(
      JSON.stringify(
        (await call(cfg, 'control', 'observer', `/v1/incidents/${id.parse(arg)}`)).data,
        null,
        2,
      ),
    );
    break;
  case 'adjustment': {
    const current = await call(cfg, 'control', 'observer', `/v1/incidents/${id.parse(arg)}`);
    if (current.status !== 200) throw Error('Unknown incident');
    const { x } = current.data as { x: Incident };
    if (x.state !== 'conflict' || x.reason !== 'evidence_mismatch' || x.adjustment)
      throw Error('Not an unresolved discrepancy');
    const r = await call(cfg, 'ledger', 'accounting', '/v1/adjustments', {
      ticket: ticket.parse(extra),
      incidentId: x.id,
      scope: x.scope,
      ref: x.ref,
      originalUnits: x.actual,
      delta: Number(value),
    });
    console.log(r.data);
    if (r.status !== 200) process.exitCode = 1;
    break;
  }
  case 'recheck': {
    const r = await call(cfg, 'control', 'security', `/v1/incidents/${id.parse(arg)}/rechecks`, {
      version: Number(extra),
      ticket: ticket.optional().parse(value),
    });
    console.log(r.data);
    if (r.status !== 200) process.exitCode = 1;
    break;
  }
  case 'security':
  case 'owner': {
    const response = await vote(cfg, { id: id.parse(arg), version: Number(extra) }, cmd);
    console.log(response.data);
    if (response.status !== 200) process.exitCode = 1;
    break;
  }
  default:
    console.error(
      'Expected budget SCOPE | viewer | adjustment ID TICKET DELTA | recheck ID VERSION [TICKET] | example [scope] | list | inspect ID | security ID VERSION | owner ID VERSION',
    );
    process.exitCode = 1;
}
