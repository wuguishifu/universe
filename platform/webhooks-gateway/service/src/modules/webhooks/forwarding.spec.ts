import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildForwardUrl,
  forwardableHeaders,
  isRetryableStatus,
  parseWebhookUrl,
} from './forwarding.ts';

describe('parseWebhookUrl', () => {
  it('splits the service from the rest of the path', () => {
    assert.deepEqual(
      parseWebhookUrl(
        '/webhooks/finance-service/refresh-transactions',
        '/webhooks',
      ),
      { serviceName: 'finance-service', path: '/refresh-transactions' },
    );
  });

  it('keeps nested paths and the query string', () => {
    assert.deepEqual(
      parseWebhookUrl('/webhooks/finance-service/a/b?x=1&y=2', '/webhooks'),
      { serviceName: 'finance-service', path: '/a/b?x=1&y=2' },
    );
  });

  it('allows no endpoint', () => {
    assert.deepEqual(
      parseWebhookUrl('/webhooks/finance-service', '/webhooks'),
      {
        serviceName: 'finance-service',
        path: '',
      },
    );
    assert.deepEqual(
      parseWebhookUrl('/webhooks/finance-service?x=1', '/webhooks'),
      { serviceName: 'finance-service', path: '?x=1' },
    );
  });

  it('rejects other paths and bad encodings', () => {
    assert.equal(parseWebhookUrl('/register', '/webhooks'), undefined);
    assert.equal(parseWebhookUrl('/webhooks/', '/webhooks'), undefined);
    assert.equal(parseWebhookUrl('/webhooksx/a', '/webhooks'), undefined);
    assert.equal(
      parseWebhookUrl('/webhooks/%E0%A4%A/x', '/webhooks'),
      undefined,
    );
  });
});

describe('buildForwardUrl', () => {
  it('joins without doubling slashes', () => {
    assert.equal(
      buildForwardUrl('http://dev-box:3013/', '/refresh-transactions'),
      'http://dev-box:3013/refresh-transactions',
    );
    assert.equal(
      buildForwardUrl('https://dev-box.ts.net/api', '/hook?x=1'),
      'https://dev-box.ts.net/api/hook?x=1',
    );
    assert.equal(
      buildForwardUrl('http://dev-box:3013', ''),
      'http://dev-box:3013/',
    );
    assert.equal(
      buildForwardUrl('http://dev-box:3013', '?challenge=abc'),
      'http://dev-box:3013/?challenge=abc',
    );
  });

  it('resolves dot segments that stay under the base path', () => {
    assert.equal(
      buildForwardUrl('https://dev-box/api', '/a/../b'),
      'https://dev-box/api/b',
    );
    assert.equal(buildForwardUrl('https://dev-box/api', '/..'), undefined);
  });

  it('rejects paths that climb out of the base path', () => {
    for (const path of [
      '/../../x',
      '/%2e%2e/x',
      '/%2E%2E/x',
      '/.%2e/x',
      '/\\..\\..\\x',
      '/a/../../x',
    ]) {
      assert.equal(
        buildForwardUrl('https://dev-box/api', path),
        undefined,
        path,
      );
    }
  });

  it("can't reach another host", () => {
    assert.equal(
      buildForwardUrl('http://dev-box:3013', '//evil.example/x'),
      'http://dev-box:3013//evil.example/x',
    );
    assert.equal(
      buildForwardUrl('http://dev-box:3013', '@evil.example/x'),
      undefined,
    );
  });
});

describe('forwardableHeaders', () => {
  it('drops hop-by-hop headers, including ones named in Connection', () => {
    assert.deepEqual(
      forwardableHeaders({
        host: 'webhooks-gateway.example.com',
        'content-length': '12',
        connection: 'keep-alive, X-Custom-Hop',
        'x-custom-hop': 'gone',
        'transfer-encoding': 'chunked',
        'content-type': 'application/json',
        'plaid-verification': 'jwt',
        'x-multi': ['a', 'b'],
        'x-missing': undefined,
      }),
      {
        'content-type': 'application/json',
        'plaid-verification': 'jwt',
        'x-multi': ['a', 'b'],
      },
    );
  });
});

describe('isRetryableStatus', () => {
  it('retries server errors and throttling only', () => {
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(401), false);
  });
});
