import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { limits } from '../src/admission.ts';
import { comparisonScopes, depots, type Scope, scopes } from '../src/contracts.ts';
import { deliveryScope } from '../src/delivery-proof.ts';
import { exportTour } from '../tools/tour.ts';
import { custodySummary, deliverySummary, offlineSummary } from '../tools/tour-results.ts';

const read = (file: string) => readFileSync(new URL(`../docs/tour/${file}`, import.meta.url), 'utf8');

test('one-file tour has accessible diagrams, no external dependencies and exact script digests', () => {
  const page = exportTour();
  assert.match(page, /connect-src 'none'/);
  assert.doesNotMatch(
    page,
    /<script [^>]*src=|rel="stylesheet"|src="(?!data:)|<iframe|<form|\.token|localhost:|127\.0\.0\.1:/i,
  );
  assert.equal(page.match(/src="data:image\/jpeg;base64,/g)?.length, 2);
  for (const file of ['architecture.svg', 'architecture.zh-CN.svg']) {
    const svg = read(file);
    assert.match(svg, /<title id="heading">/);
    assert.match(svg, /<desc id="desc">/);
    assert.doesNotMatch(svg, /<script|href=|<foreignObject/i);
    assert.ok(page.includes(Buffer.from(svg).toString('base64')));
  }
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 3);
  for (const [, body] of scripts) {
    assert.ok(page.includes(`'sha256-${createHash('sha256').update(body).digest('base64')}'`));
    assert.doesNotMatch(body, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage|innerHTML/);
  }
  for (const [, index] of page.matchAll(/data-(?:i|alt)="(\w+)"/g)) {
    assert.ok(new RegExp(`\\b${index}:\\s*\\[`).test(scripts[2][1]), `Missing label ${index}`);
  }
});

test('the project pages share a self-contained Cora mark and the portable guide embeds it', () => {
  const mark = read('../../public/mark.svg');
  assert.match(mark, /<title[^>]*>Cora · Containment Is All You Need<\/title>/);
  assert.doesNotMatch(mark, /<script|<foreignObject|<image|href\s*=|\bon\w+\s*=|url\s*\(/i);
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const page = read(`../../${file}`);
    assert.match(page, /<img [^>]*src="public\/mark.svg"[^>]*alt="[^"]*Cora/);
  }
  for (const [page, asset] of [
    [read('index.html'), '../../public/mark.svg'],
    [read('../../public/index.html'), '/mark.svg'],
  ]) {
    assert.ok(page.includes(`href="${asset}"`));
    assert.ok(page.includes(`src="${asset}"`));
  }
  const embedded = `data:image/svg+xml;base64,${Buffer.from(mark).toString('base64')}`;
  const portable = exportTour();
  assert.ok(portable.includes(`src="${embedded}"`));
  assert.ok(portable.includes(`href="${embedded}"`));
  assert.doesNotMatch(portable, /public\/mark\.svg/);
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

test('receipt evidence counts committed jobs separately from matching outcomes', () => {
  const sample = JSON.parse(read('results.js').split(' = ')[1].trim().slice(0, -1));
  const d = sample.delivery;
  assert.equal(d.offered, d.verified + d.held);
  assert.equal(d.verified, d.confirmed + d.conflict);
  assert.ok(d.conflict > 0 && d.held > 0 && d.confirmed > 0);
  const base = deliveryScope.options.map((name) => ({
    name,
    core: 5,
    legitimate: 2,
    disputedExposure: 2,
    receipts: null,
  }));
  const paired = {
    schema: 1,
    synthetic: true,
    passed: true,
    requestedCore: 20,
    normalDistributions: 8,
    disputedDistributions: 4,
    core: { aggregate: 20, verified: 20 },
    legitimate: { aggregate: 8, verified: 6 },
    aggregate: base,
    verified: base.map((r, i) => ({
      ...r,
      legitimate: i % 2 ? 1 : 2,
      disputedExposure: 0,
      receipts: { confirmed: i % 2 ? 0 : 2, conflict: i % 2, awaiting: 0, partial: 0 },
    })),
  };
  assert.deepEqual(deliverySummary(paired), d);
  paired.verified[0].receipts.confirmed = 1;
  assert.throws(() => deliverySummary(paired));
});

test('all three depot checkpoints balance and exclude request details', () => {
  const sample = JSON.parse(read('results.js').split(' = ')[1].trim().slice(0, -1));
  const d = sample.logistics;
  assert.deepEqual(
    d.sites.map((x: { name: string }) => x.name),
    [...depots],
  );
  const checkpoints = (key: string) =>
    d.sites.map((site: Record<string, unknown>) => ({ name: site.name, balance: site[key] }));
  const drill = {
    schema: 1,
    synthetic: true,
    passed: true,
    rounds: 36,
    restoredStaged: d.staged,
    duplicateDebits: 0,
    unresolvedDepots: 1,
    recovered: checkpoints('start'),
    afterScans: checkpoints('scans'),
    results: checkpoints('final').map((row: object) => ({
      ...row,
      passed: true,
      tracking: 'ignored',
      duplicateDebits: 0,
      measurement: {
        offered: 36,
        completed: 36,
        settled: 4,
        deferred: 4,
        settlementMs: 42,
        heldEffects: 0,
      },
    })),
  };
  assert.deepEqual(custodySummary(drill), d);
  drill.results[0].balance.onHand++;
  assert.throws(() => custodySummary(drill));
  drill.results[0].balance.onHand--;
  drill.afterScans.reverse();
  assert.throws(() => custodySummary(drill));
});

test('the guide restores only supported bilingual choices from web and local file links', async () => {
  await import(new URL('../docs/tour/view.js', import.meta.url).href);
  type Choices = { lang: string; scene: string; mode: string; step: string; section: string };
  const { tourView } = globalThis as typeof globalThis & {
    tourView: {
      read(url: URL, actions: string[]): Choices;
      link(protocol: string, choices: Choices): string;
    };
  };
  const actions = ['export_report', 'broadcast', 'export_members', 'batch_refund'];
  const defaults = {
    lang: 'zh',
    scene: 'export_report',
    mode: 'pressure',
    step: 'start',
    section: 'top',
  };
  for (const base of ['https://example.invalid/guide.html', 'file:///tour.html']) {
    const url = new URL(base);
    const read = (suffix: string) => tourView.read(new URL(suffix, url), actions);
    assert.deepEqual(read('?lang=en#design'), { ...defaults, lang: 'en', section: 'design' });
    assert.deepEqual(
      read('?lang=en&lang=zh&scene=constructor&step=__proto__&mode=other#unknown'),
      defaults,
    );
    for (const lang of ['zh', 'en'])
      for (const scene of actions)
        for (const mode of ['idle', 'pressure'])
          for (const step of ['start', 'scans', 'final']) {
            const state = { lang, scene, step, mode, section: 'warehouse' };
            const link = tourView.link(url.protocol, state);
            if (url.protocol === 'file:') assert.match(link, /^#warehouse\?/);
            assert.deepEqual(read(link), state);
          }
  }
});

test('the GitHub entry points and offline language selector remain paired', () => {
  const project = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const { version } = JSON.parse(project('package.json'));
  for (const base of ['', 'docs/tour/']) {
    const en = project(`${base}README.md`);
    const zh = project(`${base}README.zh-CN.md`);
    assert.ok(en.includes('**English** · [简体中文](README.zh-CN.md)'));
    assert.ok(zh.includes('[English](README.md) · **简体中文**'));
    if (!base)
      for (const [text, other] of [
        [en, zh],
        [zh, en],
      ]) {
        const anchors = [...text.matchAll(/\(README(?:\.zh-CN)?\.md#(guide-[a-z]+)\)/g)];
        assert.equal(anchors.length, 6);
        for (const [, id] of anchors) assert.ok(other.includes(`<a name="${id}"></a>`), id);
        assert.ok(text.includes(`v${version}`));
        for (const name of [
          'tour',
          'business:compare',
          'reconcile',
          'delivery-drill',
          'logistics-drill',
        ])
          assert.ok(text.includes(`npm run ${name}`), name);
      }
  }
  const html = read('index.html');
  assert.match(html, /data-lang="zh" lang="zh-CN" aria-pressed="true">简体中文/);
  assert.match(html, /data-lang="en" lang="en" aria-pressed="false">English/);
  const js = read('tour.js');
  assert.ok(js.includes('npm run reconcile') && js.includes('npm run business:compare'));
});

test('offline guide findings track the detached example and paired business replays', () => {
  const data = JSON.parse(read('results.js').split(' = ')[1].trim().slice(0, -1));
  const snapshot = offlineSummary();
  assert.deepEqual(data.offline, snapshot);
  assert.deepEqual(
    new Set(snapshot.scenarios.map((r) => r.action)),
    new Set(['batch_refund', 'broadcast', 'export_report']),
  );
  assert.equal(snapshot.waiting + snapshot.disputed, data.logistics.staged);
  assert.equal(snapshot.waiting, data.logistics.sites[1].scans.delivered);
  assert.equal(snapshot.disputed, data.logistics.sites[0].scans.disputed);
});
