import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { cluster, localConfig } from '../src/cluster.ts';
import type { Alert, Config, Incident } from '../src/contracts.ts';
import { call } from '../src/http.ts';

export function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'boundary-test-'));
  const config = localConfig(dir, true);
  const lab = cluster(config);
  async function dispose() {
    await lab.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
  return { lab, c: config, dispose };
}
// Inject a small transport delay between independent process clocks without
// changing the caller's timestamp. Exact age bounds use a single logical clock.
export async function deliverProposal(c: Config, body: unknown) {
  await delay(30);
  return call(c, 'gateway', 'proposer', '/v1/proposals', body);
}
export function alarm(id: string, ref: string): Alert {
  return {
    id,
    rule: { id: '120101', level: 12 },
    data: { scope: 'store-A17', ref, action: 'export_members' },
  };
}
export async function detail(c: Config, id: string) {
  const r = await call(c, 'control', 'observer', `/v1/incidents/${id}`);
  return r.data as { x: Incident; history: { actor: string; event: string; snapshot: Incident }[] };
}
