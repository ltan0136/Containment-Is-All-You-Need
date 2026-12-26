import { type ChildProcess, fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type Config, type Role, roles, type Service, type Tokens } from './contracts.ts';
import { enroll, enrollment } from './reviewer-keys.ts';

export const capabilities: Record<Service, Role[]> = {
  control: [
    'wazuh',
    'otel',
    'receipt_reader',
    'detector',
    'executor',
    'release',
    'observer',
    'security',
    'owner',
  ],
  gateway: [
    'continuity',
    'inspector',
    'guardian',
    'proposer',
    'analyst',
    'registrar',
    'journal',
    'client',
    'executor',
    'release',
  ],
  ledger: ['accounting', 'receipt_reader', 'courier', 'recipient'],
  detector: ['detector', 'journal'],
};
export const dedicated: readonly Role[] = [
  'continuity',
  'courier',
  'recipient',
  'inspector',
  'guardian',
  'proposer',
  'analyst',
  'otel',
  'wazuh',
  'release',
  'registrar',
];
function credentials(dir: string, witnessDir: string, initialize: boolean) {
  if (initialize) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'tokens.json');
  if (initialize && !existsSync(path)) {
    const data = Object.fromEntries(
      roles
        .filter((role) => !dedicated.includes(role))
        .map((role) => [role, randomBytes(32).toString('hex')]),
    );
    writeFileSync(path, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
  }
  const tokens: Tokens = JSON.parse(readFileSync(path, 'utf8'));
  // A separate file lets the connector run without access to the application's other roles.
  // Preserve existing enrollments when adding a new capability.
  for (const role of dedicated) {
    const path = join(dir, `${role}.token`);
    if (initialize && !existsSync(path))
      writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    tokens[role] = readFileSync(path, 'utf8').trim();
  }
  if (
    roles.some((key) => typeof tokens[key] !== 'string' || !/^[a-f0-9]{64}$/.test(tokens[key] ?? '')) ||
    new Set(roles.map((k) => tokens[k])).size !== roles.length
  )
    throw Error('Invalid or reused role token');
  const pin = join(dir, 'enrollment.json');
  const first = initialize && !existsSync(pin);
  const reviewKeys = enroll(dir, first);
  if (initialize) mkdirSync(witnessDir, { recursive: true, mode: 0o700 });
  const witnessKey = enrollment(join(witnessDir, 'witness.pem'), first);
  if (Object.values(reviewKeys).includes(witnessKey))
    throw Error('Witness must use an independent key');
  const expected = JSON.stringify({ reviewKeys, witnessKey });
  if (first) writeFileSync(pin, expected, { flag: 'wx', mode: 0o600 });
  if (readFileSync(pin, 'utf8') !== expected) throw Error('Signing key enrollment drift');
  return { tokens, reviewKeys, witnessKey };
}

export function checkCredentials(dir: string) {
  credentials(dir, dir, false);
}

export function localConfig(dir = resolve('.guard'), ephemeral = false, witnessDir = dir): Config {
  return {
    dir,
    ...credentials(dir, witnessDir, true),
    ports: ephemeral
      ? { gateway: 0, ledger: 0, control: 0 }
      : { gateway: 8411, ledger: 8412, control: 8410 },
    interval: ephemeral ? 60 : 350,
    timeout: 1800,
    approvalMs: 300_000,
  };
}

export function cluster(config: Config, unexpected?: (service: Service) => void) {
  const children = new Map<Service, ChildProcess>();
  async function start(service: Service, view: Config = config) {
    if (children.has(service)) throw Error(`${service} already running`);
    const child = fork(new URL('./process.ts', import.meta.url), [], {
      execArgv: [],
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    children.set(service, child);
    child.once('exit', () => {
      if (children.get(service) === child) {
        children.delete(service);
        unexpected?.(service);
      }
    });
    const tokens = Object.fromEntries(capabilities[service].map((key) => [key, view.tokens[key]]));
    const ready = new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(`Startup timeout: ${service}`)), 15_000);
      const fail = () => {
        clearTimeout(timer);
        reject(Error(`Startup failed: ${service}`));
      };
      child.once('error', fail);
      child.once('exit', fail);
      child.once('message', (data: { port: number }) => {
        clearTimeout(timer);
        resolve(data.port);
      });
    });
    child.send({ service, c: { ...view, tokens } });
    const port = await ready;
    if (service !== 'detector') config.ports[service] = port;
  }
  async function stop(service: Service) {
    const child = children.get(service);
    if (!child) return;
    children.delete(service);
    const exit = once(child, 'exit');
    child.kill('SIGKILL');
    await exit;
  }
  async function startAll() {
    await start('gateway');
    await start('ledger');
    await start('control');
    await start('detector');
  }
  async function shutdown() {
    await Promise.all([...children.keys()].map(stop));
  }
  return { config, start, stop, startAll, shutdown };
}
export type Cluster = ReturnType<typeof cluster>;
