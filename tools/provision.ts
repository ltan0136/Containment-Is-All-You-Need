import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { capabilities, localConfig } from '../src/cluster.ts';
import { reviewers } from '../src/review.ts';

const root = resolve('.guard/compose');
const operator = join(root, 'operator');
const c = localConfig(operator, false, join(root, 'witness'));
function provision(name: string, data: object) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, 'state'), { recursive: true, mode: 0o700 });
  const path = join(dir, 'config.json');
  const value = JSON.stringify(data);
  if (existsSync(path)) {
    const previous = JSON.parse(readFileSync(path, 'utf8'));
    const next = JSON.parse(value);
    if (isDeepStrictEqual(previous, next)) return;
    if (!Object.hasOwn(previous, 'witnessKey')) previous.witnessKey = next.witnessKey;
    // Add newly enrolled roles only. Refuse any change to an existing value.
    if (
      !previous.tokens ||
      !isDeepStrictEqual({ ...next, tokens: { ...next.tokens, ...previous.tokens } }, next) ||
      !isDeepStrictEqual({ ...previous, tokens: next.tokens }, next)
    )
      throw Error(`Credential drift for ${name}. Stop and reconcile enrollment first.`);
    writeFileSync(`${path}.new`, value, { flag: 'wx', mode: 0o600 });
    renameSync(`${path}.new`, path);
  } else writeFileSync(path, value, { flag: 'wx', mode: 0o600 });
}
for (const [service, roles] of Object.entries(capabilities)) {
  const tokens = Object.fromEntries(roles.map((role) => [role, c.tokens[role]]));
  provision(service, { ...c, dir: '/state', network: 'compose', tokens });
}
// The host retains the bootstrap directory. No container receives the whole directory.
provision('exercise', {
  ...c,
  dir: '/operator',
  network: 'compose',
  tokens: {
    client: c.tokens.client,
    accounting: c.tokens.accounting,
    registrar: c.tokens.registrar,
    observer: c.tokens.observer,
  },
});
for (const role of reviewers) {
  provision(`review-${role}`, {
    ...c,
    dir: '/review',
    network: 'compose',
    tokens: {
      [role]: c.tokens[role],
      inspector: c.tokens.inspector,
      receipt_reader: c.tokens.receipt_reader,
    },
  });
}
provision('bridge', { ...c, dir: '/state', network: 'compose', tokens: { wazuh: c.tokens.wazuh } });
const env = join(root, 'collector.env');
const content = `GUARD_OTLP=${c.tokens.otel}\n`;
if (!existsSync(env)) writeFileSync(env, content, { flag: 'wx', mode: 0o600 });
if (readFileSync(env, 'utf8') !== content) throw Error('Collector credential drift');
writeFileSync(join(root, 'outlet.ndjson'), '', { flag: 'a', mode: 0o644 });
const secret = () => randomBytes(32).toString('hex');
const path = join(operator, 'shop.json');
if (!existsSync(path))
  writeFileSync(path, JSON.stringify({ front: secret(), outbound: secret() }), {
    flag: 'wx',
    mode: 0o600,
  });
const { front, outbound } = JSON.parse(readFileSync(path, 'utf8'));
// The outlet gets its own reader secret. It cannot use it to query the gateway.
const readerPath = join(operator, 'outlet-continuity.token');
if (!existsSync(readerPath)) writeFileSync(readerPath, secret(), { flag: 'wx', mode: 0o600 });
const reader = readFileSync(readerPath, 'utf8').trim();
if (
  !/^[a-f0-9]{64}$/.test(reader) ||
  [front, outbound, ...Object.values(c.tokens)].includes(reader) ||
  [front, outbound].includes(c.tokens.continuity)
)
  throw Error('Invalid or reused continuity credential');
provision('shop', {
  ...c,
  dir: '/state',
  network: 'compose',
  tokens: { client: outbound, continuity: reader },
  front,
});
console.log('Prepared separate private service views. No published ports.');
