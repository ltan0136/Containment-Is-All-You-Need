import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Review, type Reviewer, reviewers, statement } from './review.ts';

function path(dir: string, role: Reviewer) {
  return join(dir, `review-${role}.pem`);
}
export function enroll(dir: string) {
  const keys = {} as Record<Reviewer, string>;
  for (const role of reviewers) {
    const file = path(dir, role);
    if (!existsSync(file)) {
      const pair = generateKeyPairSync('ed25519');
      writeFileSync(file, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), {
        mode: 0o600,
        flag: 'wx',
      });
    }
    const key = createPublicKey(readFileSync(file));
    if (key.asymmetricKeyType !== 'ed25519') throw Error('Unexpected review key type');
    keys[role] = key.export({ type: 'spki', format: 'pem' }).toString();
  }
  if (keys.security === keys.owner) throw Error('Reviewer keys must be distinct');
  return keys;
}
export function signReview(dir: string, role: Reviewer, value: Review) {
  return sign(null, statement(role, value), readFileSync(path(dir, role))).toString('base64url');
}
