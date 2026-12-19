/**
 * The codes Convex answers with when it has checked a token and won't take it. Left out on purpose:
 * `AuthProviderDiscoveryFailed`, where it couldn't fetch the keys to check the token with, so the
 * token may well be good.
 */
const REJECTED_TOKEN_CODES: ReadonlySet<unknown> = new Set([
  // The issuer or audience isn't one of the deployment's.
  'NoAuthProvider',
  // The signature doesn't match the issuer's keys, or the token has expired.
  'Unauthenticated',
  // It isn't a usable JWT.
  'InvalidAuthHeader',
]);

/**
 * Whether a Convex call failed because Convex rejected the caller's token, rather than because
 * Convex is unreachable or the function itself threw.
 *
 * The HTTP client puts the response body in the message and drops the status, so this reads
 * `{"code":"NoAuthProvider","message":"…"}` from there. A function's own error isn't bare JSON.
 */
export function isRejectedToken(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  let body: unknown;
  try {
    body = JSON.parse(error.message);
  } catch {
    return false;
  }
  return (
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    REJECTED_TOKEN_CODES.has(body.code)
  );
}
