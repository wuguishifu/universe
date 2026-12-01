import { decodeProtectedHeader, importJWK, jwtVerify } from 'jose';

import { createHash, timingSafeEqual } from 'node:crypto';

// Plain functions (no Nest) so plaid-webhook-verification.spec.ts can run them under `node --test`.

/** The parts of a key from Plaid's /webhook_verification_key/get that are used here. */
export type PlaidWebhookKey = {
  kty: string;
  crv: string;
  x: string;
  y: string;
  /** Set once Plaid has rotated the key out. */
  expired_at?: number | null;
};

/** The webhook isn't from Plaid, or was changed or replayed: answered with a 401. */
export class WebhookVerificationError extends Error {
  override readonly name = 'WebhookVerificationError';
}

/** Plaid's limit: a webhook signed longer ago than this is treated as a replay. */
const MAX_AGE = '5m';

/**
 * Checks a webhook against its `Plaid-Verification` header, an ES256 JWT that Plaid signs with the
 * key named by its `kid`. The token has to be at most 5 minutes old, and its `request_body_sha256`
 * has to match the body exactly as received, so the body must be the raw bytes, not re-serialized
 * JSON.
 *
 * @throws WebhookVerificationError if the webhook doesn't check out. Errors from `getKey` (Plaid
 * being unreachable) are passed through, so they can be answered with a 500 and retried.
 */
export async function verifyPlaidWebhook({
  token,
  body,
  getKey,
  currentDate,
}: {
  token: string | undefined;
  body: Buffer;
  getKey: (keyId: string) => Promise<PlaidWebhookKey>;
  currentDate?: Date;
}): Promise<void> {
  if (!token) {
    throw new WebhookVerificationError('No Plaid-Verification header');
  }

  let header;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw new WebhookVerificationError('Plaid-Verification is not a JWT');
  }
  if (header.alg !== 'ES256' || !header.kid) {
    throw new WebhookVerificationError(
      `Unexpected Plaid-Verification header (alg ${header.alg ?? 'none'})`,
    );
  }

  const { kty, crv, x, y, expired_at } = await getKey(header.kid);
  if (expired_at) {
    throw new WebhookVerificationError(`Key ${header.kid} has expired`);
  }

  let payload;
  try {
    const key = await importJWK({ kty, crv, x, y }, 'ES256');
    ({ payload } = await jwtVerify(token, key, {
      algorithms: ['ES256'],
      maxTokenAge: MAX_AGE,
      currentDate,
    }));
  } catch (error) {
    throw new WebhookVerificationError(
      `Bad signature: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const claimed = payload['request_body_sha256'];
  const actual = createHash('sha256').update(body).digest('hex');
  if (
    typeof claimed !== 'string' ||
    claimed.length !== actual.length ||
    !timingSafeEqual(Buffer.from(claimed), Buffer.from(actual))
  ) {
    throw new WebhookVerificationError("The body doesn't match its signature");
  }
}
