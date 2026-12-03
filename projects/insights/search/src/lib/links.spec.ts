// Run with `nx test insights-search` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { messageUrl } from './links.ts';

describe('messageUrl', () => {
  it('links to a Discord message in its channel or thread', () => {
    assert.equal(
      messageUrl({
        source: 'discord',
        containerId: '1',
        conversationId: '2',
        sourceMessageId: '3',
      }),
      'https://discord.com/channels/1/2/3',
    );
  });

  it('has no link for other sources', () => {
    assert.equal(
      messageUrl({
        source: 'messenger',
        containerId: '1',
        conversationId: '2',
        sourceMessageId: '3',
      }),
      null,
    );
  });
});
