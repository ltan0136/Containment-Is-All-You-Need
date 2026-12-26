import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { type Config, id, scope, scopes, type Tokens } from '../src/contracts.ts';
import { call } from '../src/http.ts';
import { principal } from '../src/identity.ts';
import { authorizedReservation, plannedOperation, reservation } from '../src/reservation-proof.ts';
import { booking } from '../src/reservations.ts';
import { signReservation } from '../src/reviewer-keys.ts';
import { awaitIssuance, witnessed } from '../src/witness.ts';

const enrollment = z.strictObject({
  reviewKeys: z.strictObject({ security: z.string(), owner: z.string() }),
  witnessKey: z.string(),
});
const positive = z.number().int().positive();
const response = z.strictObject({
  id,
  expires: positive,
  replayed: z.boolean(),
  status: z.enum(['reserved', 'spent', 'retired', 'expired']),
});
class ClaimError extends Error {}
const usage =
  'Expected prepare CLIENT SCOPE REF REQUEST_ID [QUANTITY], inspect ID, security|owner ID CLIENT SCOPE REF REQUEST_ID UNITS VOLUME, book ID or execute ID';

export async function reserve(dir: string, ports: Config['ports'], args: string[]) {
  const [cmd, arg, ...rest] = args;
  const read = (file: string) => readFileSync(join(dir, file), 'utf8').trim();
  const write = (file: string, data: string) =>
    writeFileSync(join(dir, file), data, { flag: 'wx', mode: 0o600 });
  const endpoint = { ports, timeout: 2500 };
  function send(actor: string, path: string, input: unknown) {
    return call(
      { ...endpoint, tokens: { client: read(`client-${principal.parse(actor)}.token`) } },
      'gateway',
      'client',
      path,
      input,
    );
  }
  if (cmd === 'prepare') {
    if (rest.length !== 3 && rest.length !== 4) throw new ClaimError(usage);
    const actor = principal.parse(arg);
    const [name, ref, requestId, quantity] = rest;
    const job = plannedOperation.parse({
      scope: name,
      action: scopes[scope.parse(name)].risk,
      ref,
      requestId,
      ...(quantity === undefined ? {} : { quantity: Number(quantity) }),
    });
    const draft = await send(actor, '/v1/reservations/prepare', job);
    const r = reservation.safeParse(draft.data);
    if (
      draft.status !== 200 ||
      !r.success ||
      r.data.principal !== actor ||
      !isDeepStrictEqual(r.data.job, job)
    )
      throw new ClaimError(
        'Cannot confirm draft or scope. Check the grant, reference, limits and enabled scope.',
      );
    write(`reservation-${r.data.id}.json`, JSON.stringify(r.data));
    return r.data;
  }
  const voting = cmd === 'security' || cmd === 'owner';
  if (
    !(voting || cmd === 'inspect' || cmd === 'book' || cmd === 'execute') ||
    rest.length !== (voting ? 6 : 0)
  )
    throw new ClaimError(usage);
  const stem = `reservation-${id.parse(arg)}`;
  const facts = reservation.parse(JSON.parse(read(`${stem}.json`)));
  if (facts.id !== arg) throw new ClaimError('Reservation file mismatch');
  if (cmd === 'inspect') return facts;
  const { job } = facts;
  const keys = enrollment.parse(JSON.parse(read('enrollment.json')));
  async function attest() {
    const { receipt_reader } = JSON.parse(read('tokens.json')) as Tokens;
    const r = await call(
      { ...endpoint, tokens: { receipt_reader } },
      'ledger',
      'receipt_reader',
      '/v1/reservation-attestations',
      facts,
    );
    await awaitIssuance(r.data);
    if (r.status !== 200 || !witnessed(keys, facts, r.data, Date.now()))
      throw new ClaimError('Ledger did not confirm this claim');
    return r.data;
  }
  if (voting) {
    const [actor, name, ref, requestId, units, volume] = rest;
    if (
      actor !== facts.principal ||
      name !== job.scope ||
      ref !== job.ref ||
      requestId !== job.requestId ||
      String(facts.units) !== units ||
      String(facts.volume) !== volume
    )
      throw new ClaimError('Expected job and measured amounts do not match this claim');
    const reply = await call(
      { ...endpoint, tokens: { inspector: read('inspector.token') } },
      'gateway',
      'inspector',
      '/v1/reservations/check',
      facts,
    );
    if (reply.status !== 200 || !isDeepStrictEqual(reply.data, { matched: true, id: facts.id }))
      throw new ClaimError('Gateway cannot confirm this claim');
    await attest();
    write(`${stem}.${cmd}.sig`, signReservation(dir, cmd, facts));
    return { id: facts.id, signed: cmd };
  }
  const file = `${stem}.submission.json`;
  // Persist the exact submitted proof before the network call so a lost response is recoverable.
  const retry = existsSync(join(dir, file));
  if (!retry && cmd === 'execute') throw new ClaimError('Book this job first');
  const input = booking.parse(
    retry
      ? JSON.parse(read(file))
      : {
          intent: facts,
          signatures: { security: read(`${stem}.security.sig`), owner: read(`${stem}.owner.sig`) },
          witness: await attest(),
        },
  );
  if (!isDeepStrictEqual(input.intent, facts) || !authorizedReservation(keys, facts, input.signatures))
    throw new ClaimError('Both signatures must cover this exact claim');
  if (!retry) write(file, JSON.stringify(input));
  const saved = await send(facts.principal, '/v1/reservations', input);
  const parsed = response.safeParse(saved.data);
  if (
    saved.status !== 200 ||
    !parsed.success ||
    parsed.data.id !== arg ||
    parsed.data.expires !== facts.expires
  )
    throw new ClaimError('Reservation unconfirmed. Inspect the claim before retrying.');
  const status = parsed.data.status;
  if (cmd === 'book') return parsed.data;
  if (status !== 'reserved' && status !== 'spent') throw new ClaimError('This claim is inactive');
  const result = await send(facts.principal, '/v1/operations', job);
  const effect = z.strictObject({ seq: positive, replayed: z.boolean() }).safeParse(result.data);
  if (result.status !== 200 || !effect.success)
    throw new ClaimError('No confirmed operation. Check holds and limits before retrying.');
  return effect.data;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const result = await reserve(
      resolve('.guard'),
      { gateway: 8411, ledger: 8412, control: 8410 },
      process.argv.slice(2),
    );
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error(
      e instanceof ClaimError
        ? e.message
        : 'Could not verify inputs, local enrollment or service response.',
    );
    process.exitCode = 1;
  }
}
