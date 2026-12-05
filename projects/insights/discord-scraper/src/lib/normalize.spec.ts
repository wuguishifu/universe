// Run with `nx test insights-discord-scraper` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  collectMentionIds,
  hashEmbedText,
  isWorthEmbedding,
  type MentionNames,
  normalizeContent,
  toEmbedText,
} from './normalize.ts';

const names: MentionNames = {
  users: new Map([['111', 'alice']]),
  roles: new Map([['222', 'mods']]),
  channels: new Map([['333', 'general']]),
};

describe('normalizeContent', () => {
  it('turns mentions into names', () => {
    assert.equal(
      normalizeContent('hey <@111> and <@!111>, ask <@&222> in <#333>', names),
      'hey @alice and @alice, ask @mods in #general',
    );
  });

  it('falls back when a name is unknown', () => {
    assert.equal(
      normalizeContent('<@999> <@&999> <#999>', names),
      '@unknown @role #unknown',
    );
  });

  it('turns custom emoji, slash commands and timestamps into text', () => {
    assert.equal(
      normalizeContent(
        'nice <:pog:123> <a:dance:456> try </join:789> at <t:1700000000:R>',
        names,
      ),
      'nice :pog: :dance: try /join at 2023-11-14 22:13 UTC',
    );
  });

  it('collapses whitespace but keeps line breaks', () => {
    assert.equal(
      normalizeContent('  one   two \n\n\n  three\t four  ', names),
      'one two\nthree four',
    );
  });

  it('leaves URLs and plain text alone', () => {
    assert.equal(
      normalizeContent('see https://example.com/a?b=1 ok', names),
      'see https://example.com/a?b=1 ok',
    );
  });
});

describe('isWorthEmbedding', () => {
  it('keeps short reactions with enough letters', () => {
    assert.equal(isWorthEmbedding('lol', { authorIsBot: false }), true);
  });

  it('drops messages that are only mentions, emoji or whitespace', () => {
    for (const content of [
      '',
      '   ',
      'ok',
      '👍',
      '👍🏽👍🏽👍🏽',
      '<@111>',
      '<:pog:123> <@111>',
      '🇺🇸🇺🇸',
    ]) {
      assert.equal(
        isWorthEmbedding(content, { authorIsBot: false }),
        false,
        content,
      );
    }
  });

  it('drops bots', () => {
    assert.equal(
      isWorthEmbedding('a long enough message', { authorIsBot: true }),
      false,
    );
  });

  it('counts characters, not UTF-16 units', () => {
    assert.equal(isWorthEmbedding('日本', { authorIsBot: false }), false);
    assert.equal(isWorthEmbedding('日本語', { authorIsBot: false }), true);
  });
});

describe('toEmbedText', () => {
  it('returns the normalized text and its hash', () => {
    assert.deepEqual(
      toEmbedText('hi <@111>!!', names, { authorIsBot: false }),
      {
        embedText: 'hi @alice!!',
        embedTextHash: hashEmbedText('hi @alice!!'),
      },
    );
  });

  it('returns null for messages not worth embedding', () => {
    assert.equal(toEmbedText('<@111>', names, { authorIsBot: false }), null);
  });
});

describe('hashEmbedText', () => {
  it('is stable and tells texts apart', () => {
    assert.equal(hashEmbedText('a'), hashEmbedText('a'));
    assert.notEqual(hashEmbedText('a'), hashEmbedText('b'));
  });
});

describe('collectMentionIds', () => {
  it('collects every kind of ID across messages', () => {
    const ids = collectMentionIds(['<@1> <@!2> <@&3>', '<#4> <@1>']);
    assert.deepEqual([...ids.users], ['1', '2']);
    assert.deepEqual([...ids.roles], ['3']);
    assert.deepEqual([...ids.channels], ['4']);
  });
});
