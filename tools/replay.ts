import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Problem } from '../src/http.ts';
import { normalizeWazuh } from '../src/integrations/wazuh.ts';

export function replay(input: string) {
  const seen = new Map<string, string>();
  const counts: Record<string, number> = {};
  let records = 0;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    records++;
    let outcome: string;
    try {
      if (Buffer.byteLength(line) > 16384) throw new Problem(400, 'oversize');
      const { signal } = normalizeWazuh(JSON.parse(line));
      const value = JSON.stringify(signal);
      const prior = seen.get(signal.id);
      outcome = prior === undefined ? 'eligible' : prior === value ? 'duplicate' : 'id_collision';
      if (!prior) seen.set(signal.id, value);
    } catch (e) {
      if (!(e instanceof SyntaxError || e instanceof Problem)) throw e;
      outcome = e instanceof Problem ? e.message : 'malformed';
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return { mode: 'offline', records, counts };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2] ?? 'examples/wazuh.ndjson';
  const { statSync } = await import('node:fs');
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 8_388_608) throw Error('Provide up to 8 MiB of redacted NDJSON');
  console.log(JSON.stringify(replay(readFileSync(path, 'utf8')), null, 2));
}
