// Run with `nx test web-auth` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isRejectedToken } from '../src/lib/rejected-token.ts';

/** An error as Convex's HTTP client throws it: the response body is the message. */
const httpError = (code: string, message: string) =>
  new Error(JSON.stringify({ code, message }));

describe('isRejectedToken', () => {
  it('is true when Convex rejects the token', () => {
    for (const error of [
      httpError(
        'NoAuthProvider',
        'No auth provider found matching the given token.',
      ),
      httpError('Unauthenticated', 'Could not verify OIDC token claim.'),
      httpError('InvalidAuthHeader', 'Could not parse JWT payload.'),
    ]) {
      assert.equal(isRejectedToken(error), true, error.message);
    }
  });

  it('is false when Convex could not check the token', () => {
    for (const error of [
      httpError(
        'AuthProviderDiscoveryFailed',
        'Auth provider discovery failed',
      ),
      httpError('InternalServerError', 'Your request could not be completed.'),
      new TypeError('fetch failed'),
      new Error('<html>502 Bad Gateway</html>'),
      new Error(''),
    ]) {
      assert.equal(isRejectedToken(error), false, error.message);
    }
  });

  it('is false when the function itself throws', () => {
    for (const message of [
      '[Request ID: 0123456789abcdef] Server Error',
      '[Request ID: 0123456789abcdef] Server Error\nUncaught ConvexError: {"code":"Unauthenticated"}',
    ]) {
      assert.equal(isRejectedToken(new Error(message)), false, message);
    }
  });

  it('is false for anything else', () => {
    for (const value of [
      undefined,
      null,
      'NoAuthProvider',
      { code: 'NoAuthProvider' },
      new Error('null'),
      new Error('"NoAuthProvider"'),
    ]) {
      assert.equal(isRejectedToken(value), false);
    }
  });
});
