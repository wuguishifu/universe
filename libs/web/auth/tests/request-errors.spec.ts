// Run with `nx test web-auth` (Node's built-in test runner; Node strips the types).
import { ConvexError } from 'convex/values';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { requestErrorMessage } from '../src/lib/request-errors.ts';

const FALLBACK = "Couldn't send your request. Try again.";

describe('requestErrorMessage', () => {
  it('explains the errors a request can fail with', () => {
    assert.match(
      requestErrorMessage(new ConvexError({ code: 'too_many_requests' })),
      /too many requests/,
    );
    assert.match(
      requestErrorMessage(new ConvexError({ code: 'invalid_email' })),
      /email address/,
    );
  });

  it('falls back for anything else', () => {
    for (const error of [
      new ConvexError({ code: 'something_new' }),
      new ConvexError('text'),
      new Error('[Request ID: abc] Server Error'),
      undefined,
    ]) {
      assert.equal(requestErrorMessage(error), FALLBACK);
    }
  });
});
