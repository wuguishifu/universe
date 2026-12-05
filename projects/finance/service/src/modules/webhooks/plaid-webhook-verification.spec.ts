import { exportJWK, generateKeyPair, SignJWT } from 'jose';

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import {
  type PlaidWebhookKey,
  verifyPlaidWebhook,
  WebhookVerificationError,
} from './plaid-webhook-verification.ts';

const { publicKey, privateKey } = await generateKeyPair('ES256');
const jwk = await exportJWK(publicKey);
assert.ok(jwk.kty && jwk.crv && jwk.x && jwk.y);
const plaidKey: PlaidWebhookKey = {
  kty: jwk.kty,
  crv: jwk.crv,
  x: jwk.x,
  y: jwk.y,
};
const body = Buffer.from(
  '{\n  "webhook_type": "TRANSACTIONS",\n  "webhook_code": "SYNC_UPDATES_AVAILABLE"\n}',
);
const sha256 = (data: Buffer) =>
  createHash('sha256').update(data).digest('hex');

const sign = ({
  bodyHash = sha256(body),
  issuedAt = new Date(),
  kid = 'key-1',
  key = privateKey,
}: {
  bodyHash?: string;
  issuedAt?: Date;
  kid?: string;
  key?: CryptoKey;
} = {}) =>
  new SignJWT({ request_body_sha256: bodyHash })
    .setProtectedHeader({ alg: 'ES256', kid })
    .setIssuedAt(issuedAt)
    .sign(key);

const getKey = (keyId: string): Promise<PlaidWebhookKey> =>
  keyId === 'key-1'
    ? Promise.resolve({ ...plaidKey, expired_at: null })
    : Promise.reject(new Error(`no key ${keyId}`));

const rejects = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof WebhookVerificationError);
    assert.match(error.message, message);
    return true;
  });

describe('verifyPlaidWebhook', () => {
  it('accepts a webhook Plaid signed', async () => {
    await verifyPlaidWebhook({ token: await sign(), body, getKey });
  });

  it('rejects a missing header', async () => {
    await rejects(
      verifyPlaidWebhook({ token: undefined, body, getKey }),
      /No Plaid-Verification/,
    );
  });

  it('rejects a body that was changed', async () => {
    await rejects(
      verifyPlaidWebhook({
        token: await sign(),
        body: Buffer.from(body.toString().replace('TRANSACTIONS', 'ITEM')),
        getKey,
      }),
      /doesn't match/,
    );
  });

  it('rejects the same JSON with different whitespace', async () => {
    await rejects(
      verifyPlaidWebhook({
        token: await sign(),
        body: Buffer.from(JSON.stringify(JSON.parse(body.toString()))),
        getKey,
      }),
      /doesn't match/,
    );
  });

  it('rejects a token older than 5 minutes', async () => {
    await rejects(
      verifyPlaidWebhook({
        token: await sign({ issuedAt: new Date(Date.now() - 6 * 60 * 1000) }),
        body,
        getKey,
      }),
      /Bad signature/,
    );
  });

  it('rejects a token signed with another key', async () => {
    const other = await generateKeyPair('ES256');
    await rejects(
      verifyPlaidWebhook({
        token: await sign({ key: other.privateKey }),
        body,
        getKey,
      }),
      /Bad signature/,
    );
  });

  it('rejects an expired key', async () => {
    await rejects(
      verifyPlaidWebhook({
        token: await sign(),
        body,
        getKey: () => Promise.resolve({ ...plaidKey, expired_at: 1 }),
      }),
      /expired/,
    );
  });

  it("passes through errors getting the key, so they aren't 401s", async () => {
    await assert.rejects(
      verifyPlaidWebhook({ token: await sign({ kid: 'key-2' }), body, getKey }),
      (error) => !(error instanceof WebhookVerificationError),
    );
  });
});
