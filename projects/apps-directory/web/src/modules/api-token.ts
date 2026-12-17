import 'server-only';

import { createHash, timingSafeEqual } from 'crypto';

import { requireEnv } from './server-env';

/**
 * Whether an `Authorization` header carries `Bearer <API_TOKEN>`, the token callers outside the
 * app (CI workflows) use for apps-directory-web's API.
 */
export function isAuthorized(header: string | null): boolean {
  const token = header?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return false;
  // Hashed first so both sides are the same length, which timingSafeEqual needs.
  return timingSafeEqual(sha256(token), sha256(requireEnv('API_TOKEN')));
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}
