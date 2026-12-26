import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localConfig } from '../src/cluster.ts';
import { type Incident, id, scope, ticket } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { fingerprint } from '../src/identity.ts';
import { client, vote } from './client.ts';

const cfg = localConfig();
const [cmd, arg, extra, value] = process.argv.slice(2);
switch (cmd) {
  case 'assets': {
    const r = await call(cfg, 'control', 'observer', '/v1/assets');
    console.log(JSON.stringify(r.data, null, 2));
    if (r.status !== 200) process.exitCode = 1;
    break;
  }
  case 'grant-client':
  case 'revoke-client': {
    if (!arg || !/^[a-z][a-z0-9-]{2,47}$/.test(arg)) throw Error('Supply a unique principal name');
    if (cmd === 'revoke-client') {
      const r = await call(cfg, 'gateway', 'registrar', `/v1/clients/${arg}/revoke`, {});
      console.log(r.data);
      if (r.status !== 200) process.exitCode = 1;
      break;
    }
    const name = scope.parse(extra);
    const seconds = Number(value);
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86400)
      throw Error('Lifetime must be 1 to 86400 seconds');
    const file = join(cfg.dir, `client-${arg}.token`);
    const token = randomBytes(32).toString('hex');
    writeFileSync(file, token, { flag: 'wx', mode: 0o600 });
    const r = await call(cfg, 'gateway', 'registrar', '/v1/clients', {
      principal: arg,
      scope: name,
      digest: fingerprint(token),
      expires: Date.now() + seconds * 1000,
    });
    if (r.status !== 200) throw Error('Grant unconfirmed. Check the named identity before retrying.');
    console.log('Scoped client token saved privately at', file);
    break;
  }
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
Check the independent scope total in ${x.review?.unit} before signing:
npm run operator -- security ${x.id} ${x.version} ${x.review?.exposure}
npm run operator -- owner ${x.id} ${x.version + 1} ${x.review?.exposure}`);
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
    const current = await call(cfg, 'control', cmd, `/v1/incidents/${id.parse(arg)}`);
    const x = (current.data as { x?: Incident }).x;
    if (
      !x?.review ||
      x.id !== arg ||
      x.review.id !== arg ||
      x.scope !== x.review.scope ||
      x.action !== x.review.action ||
      x.ref !== x.review.ref ||
      x.review.units !== x.expected ||
      x.actual !== x.expected ||
      x.review.deadline !== x.deadline ||
      x.review.deadline <= Date.now() ||
      x.review.deadline > Date.now() + cfg.approvalMs ||
      x.review.signals !== (x.signalCount ?? 1) ||
      x.review.ticket !== (x.adjustment?.ticket ?? null) ||
      x.state !== 'review' ||
      x.version !== Number(extra) ||
      !value ||
      Number(value) !== x.review.exposure
    )
      throw Error(
        'Inspect the current review and supply VERSION and independently verified scope total',
      );
    const response = await vote(cfg, x, cmd);
    console.log(response.data);
    if (response.status !== 200) process.exitCode = 1;
    break;
  }
  default:
    console.error(
      'Expected assets | grant-client NAME SCOPE SECONDS | revoke-client NAME | budget SCOPE | viewer | adjustment ID TICKET DELTA | recheck ID VERSION [TICKET] | example [scope] | list | inspect ID | security ID VERSION EXPOSURE | owner ID VERSION EXPOSURE',
    );
    process.exitCode = 1;
}
