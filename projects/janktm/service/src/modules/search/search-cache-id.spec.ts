// Run with `nx test janktm-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { searchCacheId } from './search-cache-id.ts';

const SEARCH = { query: 'minecraft server', limit: 20, context: 3 };

describe('searchCacheId', () => {
  it('is the same for the same search', () => {
    assert.equal(
      searchCacheId({ ...SEARCH, mode: 'fused', channelId: undefined }),
      searchCacheId({
        context: 3,
        limit: 20,
        mode: 'fused',
        query: 'minecraft server',
      }),
    );
  });

  it('differs when anything that shapes the results does', () => {
    const ids = new Set([
      searchCacheId(SEARCH),
      searchCacheId({ ...SEARCH, mode: 'fused' }),
      searchCacheId({ ...SEARCH, mode: 'windows' }),
      searchCacheId({ ...SEARCH, limit: 21 }),
      searchCacheId({ ...SEARCH, context: 2 }),
      searchCacheId({ ...SEARCH, channelId: '1' }),
      searchCacheId({ ...SEARCH, query: 'minecraft servers' }),
    ]);
    assert.equal(ids.size, 7);
  });

  it('keeps the query out of the id', () => {
    assert.doesNotMatch(searchCacheId(SEARCH), /minecraft/);
  });
});
