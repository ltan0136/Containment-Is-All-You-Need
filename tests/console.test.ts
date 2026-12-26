import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { jobLimits, limits } from '../src/admission.ts';
import { budgetSnapshot, restrictionCounts } from '../src/assets.ts';
import { origin } from '../src/http.ts';
import { fixture } from './stack.ts';

test('an inventory projection requires consistent usage, scope and deployment limits and omits control identifiers', () => {
  const usage = { jobs: 40, volume: 120, recentJobs: 9, recentVolume: 27 };
  const sample = {
    scope: 'store-A17',
    action: 'export_members',
    limits: limits.export_members,
    jobLimits,
    usage,
    reserved: { jobs: 1, volume: 25, principal: 'private' },
    activeHolds: 0,
    safety: { manual: false, generation: 0, session: 'private' },
    temporary: { id: 'private', issued: 1000, expires: 16000, jobs: 75, volume: 150 },
    extra: 'private',
  };
  const b = budgetSnapshot('store-A17', sample);
  assert.ok(b);
  assert.equal(restrictionCounts([]), null);
  assert.equal(restrictionCounts([{ budget: null }]), null);
  assert.equal(restrictionCounts([{ budget: b }, { budget: null }]), null);
  assert.deepEqual(restrictionCounts([{ budget: b }]), { held: 0, manual: 0, temporary: 1 });
  assert.equal(b.temporary?.volume, 150);
  assert.deepEqual(b.reserved, { jobs: 1, volume: 25 });
  assert.doesNotMatch(JSON.stringify(b), /private/);
  for (const patch of [
    { scope: 'store-B03' },
    { action: 'other' },
    { usage: { ...usage, recentJobs: 41 } },
    { usage: { ...usage, recentVolume: 121 } },
    { usage: { ...usage, jobs: -1 } },
    { limits: { ...sample.limits, total: 800 } },
    { jobLimits: { ...jobLimits, windowMs: 1 } },
    { reserved: { jobs: 0, volume: 1 } },
    { reserved: { jobs: 26, volume: 1 } },
    { reserved: { jobs: 1, volume: 51 } },
    { temporary: { ...sample.temporary, jobs: 90 } },
    { temporary: { ...sample.temporary, expires: 20000 } },
    { safety: null },
    { deliveryRequired: true },
    { deliveryRequired: true, delivery: { awaiting: 1, partial: 0, conflict: 0, confirmed: 0 } },
    { activeHolds: 1.5 },
  ])
    assert.equal(budgetSnapshot('store-A17', { ...sample, ...patch }), null);
});

test('the console follows the package version and only serves a public shell before authentication', async (t) => {
  const { c, lab, dispose } = fixture();
  t.after(dispose);
  await lab.start('control');
  const url = origin(c, 'control');
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const html = await page.text();
  assert.ok(html.includes(version) && !html.includes('{{version}}'));
  assert.match(html, /id="coverage"/);
  for (const token of Object.values(c.tokens)) assert.ok(!html.includes(token));
  assert.equal((await fetch(`${url}/v1/assets`)).status, 401);
  assert.equal((await fetch(`${url}/v1/incidents`)).status, 401);
});
