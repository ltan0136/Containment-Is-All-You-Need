import { jobLimits, limits } from '../admission.ts';
import type { Episode } from './episodes.ts';

// Counterfactual only. Assume the same next burst arrives before any capacity ages out.
// Spread the gross units over the jobs as evenly as integer accounting permits.
function serve(e: Episode, reduced: boolean) {
  const s = e.observed;
  const ceiling = limits[e.action];
  const fraction = reduced ? 0.75 : 1;
  const jobsLeft = Math.min(
    Math.ceil(s.maxJobs * fraction) - s.jobs,
    jobLimits.total - s.jobs - s.previousJobs,
  );
  const unitsLeft = Math.min(
    Math.ceil(s.maxVolume * fraction) - s.volume,
    ceiling.total - s.volume - s.previousVolume,
  );
  let jobs = 0;
  let units = 0;
  for (let i = 0; i < e.nextJobs && jobs < jobsLeft; i++) {
    const cost = Math.floor(e.nextVolume / e.nextJobs) + Number(i < e.nextVolume % e.nextJobs);
    if (cost > ceiling.single || units + cost > unitsLeft) continue;
    jobs++;
    units += cost;
  }
  return { jobs, units };
}

export function impact(data: Episode[], limit: boolean[]) {
  if (data.length !== limit.length) throw Error('Decision count mismatch');
  const create = () => ({ offered: 0, baseServed: 0, withPlan: 0, withheldJobs: 0, withheldUnits: 0 });
  const out: Record<
    string,
    { legitimate: ReturnType<typeof create>; risky: ReturnType<typeof create> }
  > = {};
  for (const [i, row] of data.entries()) {
    const unit = limits[row.action].unit;
    out[unit] ??= { legitimate: create(), risky: create() };
    const group = out[unit];
    const totals = row.risky ? group.risky : group.legitimate;
    const base = serve(row, false);
    const plan = serve(row, limit[i]);
    totals.offered += row.nextJobs;
    totals.baseServed += base.jobs;
    totals.withPlan += plan.jobs;
    totals.withheldJobs += base.jobs - plan.jobs;
    totals.withheldUnits += base.units - plan.units;
  }
  return out;
}
