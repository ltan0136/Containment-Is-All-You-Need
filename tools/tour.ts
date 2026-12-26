import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (name: string) => readFileSync(new URL(`../docs/tour/${name}`, import.meta.url));
const source = (name: string) => read(name).toString('utf8').replaceAll('\r\n', '\n');

// Build an offline document with the same assets as the checked-in guide. No server, API or keys.
export function exportTour() {
  const hashes: string[] = [];
  function script(name: string) {
    let code = source(name);
    if (name === 'tour.js') {
      for (const file of ['architecture.svg', 'architecture.zh-CN.svg'])
        code = code.replaceAll(file, `data:image/svg+xml;base64,${read(file).toString('base64')}`);
    }
    if (/<\/script/i.test(code)) throw Error('Unexpected script boundary');
    hashes.push(`'sha256-${createHash('sha256').update(code).digest('base64')}'`);
    return `<script>${code}</script>`;
  }
  const scripts = script('results.js') + script('view.js') + script('tour.js');
  const mark = '../../public/mark.svg';
  return source('index.html')
    .replaceAll(mark, `data:image/svg+xml;base64,${read(mark).toString('base64')}`)
    .replace('<link rel="stylesheet" href="tour.css">', () => `<style>${source('tour.css')}</style>`)
    .replace(
      /<script src="results.js" defer><\/script>\s*<script src="view.js" defer><\/script>\s*<script src="tour.js" defer><\/script>/,
      '',
    )
    .replace("script-src 'self'", `script-src ${hashes.join(' ')}`)
    .replace(
      /src="((?:continuity|warehouse)\.jpg)"/g,
      (_, name: string) => `src="data:image/jpeg;base64,${read(name).toString('base64')}"`,
    )
    .replaceAll(
      'architecture.zh-CN.svg',
      `data:image/svg+xml;base64,${read('architecture.zh-CN.svg').toString('base64')}`,
    )
    .replace('</body>', () => `${scripts}</body>`);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 2) throw Error('Expected npm run tour');
  mkdirSync('reports', { recursive: true });
  const file = resolve('reports/containment-tour.html');
  writeFileSync(file, exportTour());
  console.log(`Open ${file}`);
}
