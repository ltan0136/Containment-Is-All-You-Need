import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { id, key, scope, type Tokens } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { review } from '../src/review.ts';
import { signFreeze, signReview } from '../src/reviewer-keys.ts';
import { freeze, returnCommand } from '../src/safety.ts';
import { attestation } from '../src/witness.ts';

const dir = resolve('.guard');
const [command, raw, value, stamp, exposure] = process.argv.slice(2);
const name = scope.parse(raw);
const read = (name: string) => readFileSync(join(dir, name), 'utf8').trim();
const save = (name: string, data: string) =>
  writeFileSync(join(dir, name), data, { flag: 'wx', mode: 0o600 });
const endpoint = { ports: { gateway: 8411, ledger: 8412, control: 8410 }, timeout: 2500 };
async function direct(path: string, body?: unknown) {
  const response = await call(
    { ...endpoint, tokens: { guardian: read('guardian.token') } },
    'gateway',
    'guardian',
    path,
    body,
  );
  if (response.status !== 200)
    throw Error(`Gateway rejected request (HTTP ${response.status}). Check direct status.`);
  return response.data;
}
const status = () => direct(`/v1/safety/${name}`);
if (command === 'status') console.log(await status());
else if (command === 'freeze') {
  const order = freeze.parse({
    scope: name,
    id: randomUUID(),
    generation: Number(value),
    deadline: Date.now() + 60000,
  });
  console.log(await direct('/v1/safety/freeze', { order, proof: signFreeze(dir, order) }));
} else if (command === 'prepare') {
  const facts = review.parse(
    await direct('/v1/safety/prepare', { scope: name, ref: key.parse(value) }),
  );
  if (facts.scope !== name || facts.purpose !== 'resume' || facts.ref !== value)
    throw Error('Unexpected return target');
  save(`return-${facts.id}-${facts.deadline}.json`, JSON.stringify(facts));
  console.log(JSON.stringify(facts, null, 2));
} else if (command === 'security' || command === 'owner' || command === 'resume') {
  const session = id.parse(value);
  const deadline = z.coerce.number().int().positive().parse(stamp);
  const file = `return-${session}-${deadline}`;
  const facts = review.parse(JSON.parse(read(`${file}.json`)));
  if (
    facts.purpose !== 'resume' ||
    facts.scope !== name ||
    facts.id !== session ||
    facts.deadline !== deadline ||
    Date.now() >= deadline
  )
    throw Error('Invalid or expired return draft');
  if (command !== 'resume') {
    if (Number(exposure) !== facts.exposure) throw Error('Check the measured exposure first');
    save(`${file}.${command}.sig`, signReview(dir, command, facts));
    console.log('Saved approval for this draft.');
  } else {
    const tokens: Tokens = JSON.parse(read('tokens.json'));
    const reply = await call(
      { ...endpoint, tokens: { receipt_reader: tokens.receipt_reader } },
      'ledger',
      'receipt_reader',
      '/v1/attestations',
      facts,
    );
    if (reply.status !== 200) throw Error('Missing independent ledger match');
    const input = returnCommand.parse({
      approval: {
        review: facts,
        signatures: { security: read(`${file}.security.sig`), owner: read(`${file}.owner.sig`) },
      },
      witness: attestation.parse(reply.data),
    });
    console.log(await direct('/v1/safety/resume', input));
    console.log(await status());
  }
} else throw Error('Expected status, freeze, prepare, security, owner or resume');
