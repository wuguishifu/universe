// Run with `nx test clipper-web` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isAllowedRequest, serviceTarget } from './forward.ts';

describe('serviceTarget', () => {
  it('goes to API routes', () => {
    assert.equal(
      serviceTarget('https://clipper.example.com', '/api/library?page=2')?.href,
      'https://clipper.example.com/api/library?page=2',
    );
  });

  it("keeps the base URL's path", () => {
    const base = 'http://localhost:3008/clipper/';
    assert.equal(
      serviceTarget(base, '/api/library')?.href,
      'http://localhost:3008/clipper/api/library',
    );
    assert.equal(serviceTarget(base, '/../api/library'), null);
  });

  it('goes nowhere else', () => {
    for (const path of [
      'https://elsewhere.example.com/api/library',
      '//elsewhere.example.com/api/library',
      '@elsewhere.example.com/api/library',
      '/api/../health',
      '/api/%2e%2e/health',
      '/health',
      '/apix',
      'api/library',
    ]) {
      assert.equal(
        serviceTarget('https://clipper.example.com', path),
        null,
        `${path} was let through`,
      );
    }
  });
});

describe('isAllowedRequest', () => {
  it('lets reads through from anywhere', () => {
    assert.ok(isAllowedRequest('GET', null, 'clips.example.com'));
    assert.ok(
      isAllowedRequest('HEAD', 'https://evil.example', 'clips.example.com'),
    );
  });

  it('lets changes through only from this app', () => {
    assert.ok(
      isAllowedRequest(
        'PATCH',
        'https://clips.example.com',
        'clips.example.com',
      ),
    );
    assert.ok(
      isAllowedRequest('POST', 'http://localhost:4206', 'localhost:4206'),
    );
    for (const origin of [
      null,
      'null',
      'https://evil.example',
      'https://clips.example.com.evil.example',
    ]) {
      assert.ok(
        !isAllowedRequest('PATCH', origin, 'clips.example.com'),
        `${origin} was let through`,
      );
    }
    assert.ok(!isAllowedRequest('DELETE', 'https://clips.example.com', null));
  });
});
