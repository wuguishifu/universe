// Run with `nx test insights-discord-scraper` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { conversationKind, hasOwnMessages } from './channels.ts';
import {
  type DiscordMessage,
  isStoredMessage,
  mapDiscordMessage,
} from './messages.ts';

const conversation = {
  containerId: 'guild',
  conversationId: 'thread',
  parentConversationId: 'channel',
};

function message(overrides: Partial<DiscordMessage> = {}): DiscordMessage {
  return {
    id: '10',
    channel_id: 'thread',
    type: 0,
    content: 'hello there',
    timestamp: '2024-01-02T03:04:05.000Z',
    edited_timestamp: null,
    author: {
      id: 'u1',
      username: 'alice_',
      global_name: 'Alice',
      discriminator: '0',
      avatar: null,
    },
    attachments: [],
    embeds: [],
    mentions: [],
    mention_roles: [],
    mention_everyone: false,
    pinned: false,
    tts: false,
    ...overrides,
  };
}

describe('mapDiscordMessage', () => {
  it('maps the common columns and keeps the raw message', () => {
    const raw = message();
    const row = mapDiscordMessage(raw, conversation);
    assert.equal(row.sourceMessageId, '10');
    assert.equal(row.conversationId, 'thread');
    assert.equal(row.parentConversationId, 'channel');
    assert.equal(row.authorName, 'Alice');
    assert.equal(row.authorIsBot, false);
    assert.equal(row.replyToSourceMessageId, null);
    assert.deepEqual(row.createdAt, new Date('2024-01-02T03:04:05.000Z'));
    assert.equal(row.editedAt, null);
    assert.equal(row.raw, raw);
  });

  it('prefers the gateway nickname, then the stored one, then the display name', () => {
    const known = { username: 'alice_', globalName: 'Alice', nickname: 'Al' };
    assert.equal(
      mapDiscordMessage(
        message({ member: { nick: 'Ally' } }),
        conversation,
        known,
      ).authorName,
      'Ally',
    );
    assert.equal(
      mapDiscordMessage(message(), conversation, known).authorName,
      'Al',
    );
    assert.equal(
      mapDiscordMessage(
        message({
          author: {
            id: 'u1',
            username: 'alice_',
            global_name: null,
            discriminator: '0',
            avatar: null,
          },
        }),
        conversation,
      ).authorName,
      'alice_',
    );
  });

  it('keeps the replied-to message ID only for replies', () => {
    const reference = {
      message_id: '5',
      channel_id: 'thread',
      guild_id: 'guild',
    };
    assert.equal(
      mapDiscordMessage(
        message({ type: 19, message_reference: reference }),
        conversation,
      ).replyToSourceMessageId,
      '5',
    );
    // A thread starter references the message the thread started from.
    assert.equal(
      mapDiscordMessage(
        message({ type: 21, message_reference: reference }),
        conversation,
      ).replyToSourceMessageId,
      null,
    );
  });

  it('marks bots and webhooks', () => {
    const bot = message({
      author: {
        id: 'b',
        username: 'bot',
        global_name: null,
        discriminator: '0',
        avatar: null,
        bot: true,
      },
    });
    assert.equal(mapDiscordMessage(bot, conversation).authorIsBot, true);
    assert.equal(
      mapDiscordMessage(message({ webhook_id: 'w' }), conversation).authorIsBot,
      true,
    );
  });

  it('keeps attachment metadata', () => {
    const row = mapDiscordMessage(
      message({
        attachments: [
          {
            id: 'a',
            filename: 'cat.png',
            content_type: 'image/png',
            size: 12,
            url: 'https://cdn.example.com/cat.png',
            proxy_url: '',
          },
        ],
      }),
      conversation,
    );
    assert.deepEqual(row.attachments, [
      {
        id: 'a',
        filename: 'cat.png',
        contentType: 'image/png',
        size: 12,
        url: 'https://cdn.example.com/cat.png',
      },
    ]);
  });
});

describe('isStoredMessage', () => {
  it('keeps conversation messages and skips system ones', () => {
    for (const type of [0, 19, 20, 21])
      assert.equal(isStoredMessage({ type }), true);
    for (const type of [6, 7, 8, 18])
      assert.equal(isStoredMessage({ type }), false);
  });
});

describe('conversationKind', () => {
  it('sorts Discord channel types', () => {
    assert.equal(conversationKind(0), 'channel');
    assert.equal(conversationKind(15), 'forum');
    assert.equal(conversationKind(11), 'thread');
    assert.equal(conversationKind(4), null); // category
    assert.equal(hasOwnMessages('forum'), false);
  });
});
