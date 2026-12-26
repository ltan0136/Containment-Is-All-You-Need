import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { limits } from '../src/admission.ts';
import { comparisonScopes, type Scope, scopes } from '../src/contracts.ts';
import { exportTour } from '../tools/tour.ts';

const read = (file: string) => readFileSync(new URL(`../docs/tour/${file}`, import.meta.url), 'utf8');

test('one-file tour has accessible diagrams, no external dependencies and exact script digests', () => {
  const page = exportTour();
  assert.match(page, /connect-src 'none'/);
  assert.doesNotMatch(
    page,
    /<script [^>]*src=|rel="stylesheet"|src="(?!data:)|<iframe|<form|\.token|localhost:|127\.0\.0\.1:/i,
  );
  assert.match(page, /src="data:image\/jpeg;base64,/);
  for (const file of ['architecture.svg', 'architecture.zh-CN.svg']) {
    const svg = read(file);
    assert.match(svg, /<title id="heading">/);
    assert.match(svg, /<desc id="desc">/);
    assert.doesNotMatch(svg, /<script|href=|<foreignObject/i);
    assert.ok(page.includes(Buffer.from(svg).toString('base64')));
  }
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  for (const [, body] of scripts) {
    assert.ok(page.includes(`'sha256-${createHash('sha256').update(body).digest('base64')}'`));
    assert.doesNotMatch(body, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage|innerHTML/);
  }
  for (const [, index] of page.matchAll(/data-(?:i|alt)="(\w+)"/g)) {
    assert.ok(new RegExp(`\\b${index}:\\s*\\[`).test(scripts[1][1]), `Missing label ${index}`);
  }
});

test('guide includes all original comparison scopes, separates estimates and measurements, and shows the downside', () => {
  const sample = JSON.parse(read('results.js').split(' = ')[1].trim().slice(0, -1));
  assert.equal(sample.core, comparisonScopes.length * sample.rounds);
  const seen = new Set<string>();
  for (const row of sample.profiles) {
    seen.add(row.name);
    seen.add(row.held);
    const risk = scopes[row.name as Scope].risk;
    assert.equal(row.action, risk);
    assert.equal(scopes[row.held as Scope].risk, risk);
    assert.ok(row.fixed >= row.observed);
    assert.equal(row.observed, limits[risk].total);
    assert.equal(row.pressure.verified - row.pressure.standard, 1);
    assert.equal(row.idle.verified - row.idle.standard, -1);
  }
  assert.deepEqual(seen, new Set(comparisonScopes));
});
