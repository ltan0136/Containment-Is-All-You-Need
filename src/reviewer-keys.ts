import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Delivery,
  type Directive,
  deliveryStatement,
  directoryStatement,
} from './delivery-proof.ts';
import { type Shipment, shipmentStatement } from './logistics/proof.ts';
import { type Reservation, reservationStatement } from './reservation-proof.ts';
import { type Review, type Reviewer, reviewers, statement } from './review.ts';

import { type Freeze, freezeStatement } from './safety.ts';

function signAs(dir: string, role: Reviewer, message: Buffer) {
  return sign(null, message, readFileSync(path(dir, role))).toString('base64url');
}
export function signFreeze(dir: string, order: Freeze) {
  return signAs(dir, 'security', freezeStatement(order));
}
function path(dir: string, role: Reviewer) {
  return join(dir, `review-${role}.pem`);
}
export function enrollment(file: string, create = true) {
  if (!existsSync(file)) {
    if (!create) throw Error('Missing enrolled signing key');
    const pair = generateKeyPairSync('ed25519');
    writeFileSync(file, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), {
      mode: 0o600,
      flag: 'wx',
    });
  }
  const key = createPublicKey(createPrivateKey(readFileSync(file)));
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Unexpected signing key type');
  return key.export({ type: 'spki', format: 'pem' }).toString();
}
export function enroll(dir: string, create = true) {
  const keys = {} as Record<Reviewer, string>;
  for (const role of reviewers) {
    keys[role] = enrollment(path(dir, role), create);
  }
  if (keys.security === keys.owner) throw Error('Reviewer keys must be distinct');
  return keys;
}
export function signDirective(dir: string, value: Directive) {
  return signAs(dir, 'owner', directoryStatement(value));
}
export function signDelivery(dir: string, role: Reviewer, value: Delivery) {
  return signAs(dir, role, deliveryStatement(role, value));
}
export function signShipment(dir: string, role: Reviewer, value: Shipment) {
  return signAs(dir, role, shipmentStatement(role, value));
}
export function signReservation(dir: string, role: Reviewer, value: Reservation) {
  return signAs(dir, role, reservationStatement(role, value));
}
export function signReview(dir: string, role: Reviewer, value: Review) {
  return signAs(dir, role, statement(role, value));
}
