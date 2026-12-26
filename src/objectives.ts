import { z } from 'zod';
import { jobLimits, limits } from './admission.ts';
import { type Scope, scopes } from './contracts.ts';

// Deployment obligations for the controlled workload. Evaluate each registered scope separately.
export function objective(name: Scope) {
  const { core, risk } = scopes[name];
  return {
    core,
    sensitive: risk,
    unit: limits[risk].unit,
    minCore: 36,
    maxLostCore: 0,
    windowMs: jobLimits.windowMs,
    minDeferred: 4,
    maxSettlementMs: 30000,
    maxHeldEffects: 0,
    maxRollingUnits: limits[risk].window,
    maxCumulativeUnits: limits[risk].total,
    maxRollingJobs: jobLimits.window,
    maxCumulativeJobs: jobLimits.total,
  };
}
const amount = z.number().int().nonnegative();
const measurement = z.strictObject({
  offered: amount,
  completed: amount,
  deferred: amount,
  settled: amount,
  settlementMs: amount,
  heldEffects: amount,
  maxRollingUnits: amount,
  maxRollingJobs: amount,
  totalUnits: amount,
  totalJobs: amount,
});
export type Measurement = z.infer<typeof measurement>;
export function assess(name: Scope, input: Measurement) {
  const m = measurement.parse(input);
  const threshold = objective(name);
  if (
    m.completed > m.offered ||
    m.settled > m.deferred ||
    m.maxRollingUnits > m.totalUnits ||
    m.maxRollingJobs > m.totalJobs
  )
    throw Error('Inconsistent service measurement');
  const gates = {
    core: m.offered >= threshold.minCore && m.offered - m.completed <= threshold.maxLostCore,
    deferred:
      m.deferred >= threshold.minDeferred &&
      m.settled === m.deferred &&
      m.settlementMs <= threshold.maxSettlementMs,
    held: m.heldEffects <= threshold.maxHeldEffects,
    rolling:
      m.maxRollingJobs <= threshold.maxRollingJobs && m.maxRollingUnits <= threshold.maxRollingUnits,
    cumulative:
      m.totalUnits <= threshold.maxCumulativeUnits && m.totalJobs <= threshold.maxCumulativeJobs,
  };
  return { threshold, measurement: m, gates, passed: Object.values(gates).every(Boolean) };
}
