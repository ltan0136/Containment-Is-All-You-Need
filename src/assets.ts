import { limits } from './admission.ts';
import type { Config } from './contracts.ts';
import { scope, scopes } from './contracts.ts';
import { call, origin } from './http.ts';
import { objective } from './objectives.ts';

// Dependency health is observational. A green light never grants authorization.
export async function assets(c: Config) {
  const witness = await fetch(`${origin(c, 'ledger')}/healthz`, {
    redirect: 'error',
    signal: AbortSignal.timeout(c.timeout),
  })
    .then((r) => r.status === 200)
    .catch(() => false);
  const entries = await Promise.all(
    scope.options.map(async (name) => {
      const { core, risk } = scopes[name];
      const report = await call(c, 'gateway', 'executor', `/v1/budgets/${name}`).catch(() => null);
      return {
        scope: name,
        core,
        risk,
        unit: limits[risk].unit,
        objective: objective(name),
        gatewayReadable: report?.status === 200,
        budget: report?.status === 200 ? report.data : null,
      };
    }),
  );
  return {
    observedAt: Date.now(),
    witnessLive: witness,
    requires: {
      core: ['gateway'],
      sensitive: ['gateway', 'local_budget', 'no_active_hold'],
      centralDetection: ['gateway', 'detector', 'control'],
      recovery: ['gateway', 'ledger', 'control', 'security', 'owner'],
    },
    entries,
  };
}
