import { readFileSync } from 'node:fs';
import { reconcile } from './outcomes.ts';

const maxBytes = 1_048_576;
async function input() {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > maxBytes) throw Error('oversize');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--stdin')) {
  console.error('Usage: npm run reconcile -- [--stdin]');
  process.exitCode = 2;
} else {
  try {
    const bytes = args.length
      ? await input()
      : readFileSync(new URL('../examples/outcomes.json', import.meta.url));
    if (bytes.length > maxBytes) throw Error('oversize');
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // Every permitted string is a whitespace-free ASCII token. Restrict
    // imports to the drill encoding so duplicate object keys cannot be hidden.
    const parsed = JSON.parse(source);
    if (JSON.stringify(parsed) !== source.replace(/[ \r\n\t]/g, '')) throw Error('encoding');
    const report = reconcile(parsed);
    console.log(JSON.stringify(report, null, 2));
  } catch {
    // Parser diagnostics can include the original record. Never echo input.
    console.error('Invalid or ambiguous synthetic evidence batch.');
    process.exitCode = 1;
  }
}
