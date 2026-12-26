import { randomUUID } from 'node:crypto';
import { localConfig } from '../src/cluster.ts';
import { id, scope } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { client, vote } from './client.ts';

const cfg = localConfig();
const [cmd, arg, extra] = process.argv.slice(2);
switch (cmd) {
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
  case 'security':
  case 'owner': {
    const response = await vote(cfg, { id: id.parse(arg), version: Number(extra) }, cmd);
    console.log(response.data);
    if (response.status !== 200) process.exitCode = 1;
    break;
  }
  default:
    console.error(
      'Expected viewer | example [scope] | list | inspect ID | security ID VERSION | owner ID VERSION',
    );
    process.exitCode = 1;
}
