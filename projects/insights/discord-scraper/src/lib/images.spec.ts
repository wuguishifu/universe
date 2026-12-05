// Run with `nx test insights-discord-scraper` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { extractImages, imageMasterKey, imageObjectKey } from './images.ts';

const attachment = (overrides: Record<string, unknown> = {}) => ({
  id: '111',
  filename: 'shot.png',
  url: 'https://cdn.discordapp.com/attachments/1/111/shot.png?ex=abc',
  content_type: 'image/png',
  width: 800,
  height: 600,
  ...overrides,
});

describe('extractImages', () => {
  it('takes image attachments, with their size and type', () => {
    assert.deepEqual(extractImages({ attachments: [attachment()] }), [
      {
        sourceImageId: '111',
        kind: 'attachment',
        sourceUrl:
          'https://cdn.discordapp.com/attachments/1/111/shot.png?ex=abc',
        width: 800,
        height: 600,
        contentType: 'image/png',
      },
    ]);
  });

  it('skips files that are not images, and image types it cannot read', () => {
    const images = extractImages({
      attachments: [
        attachment({ id: '1', content_type: 'video/mp4' }),
        attachment({ id: '2', content_type: 'application/pdf' }),
        attachment({ id: '3', content_type: 'image/svg+xml' }),
        attachment({ id: '4', content_type: undefined }),
        attachment({ id: '5', content_type: 'image/jpeg' }),
        attachment({ id: '6', content_type: 'image/gif' }),
      ],
    });
    assert.deepEqual(
      images.map((image) => image.sourceImageId),
      ['5', '6'],
    );
  });

  it('skips images too small to search by, or without a known size', () => {
    const images = extractImages({
      attachments: [
        // The kind of sliver that matched every query in the spike.
        attachment({ id: 'sliver', width: 124, height: 37 }),
        attachment({ id: 'icon', width: 64, height: 64 }),
        attachment({ id: 'edge', width: 128, height: 128 }),
        attachment({ id: 'thin', width: 2000, height: 63 }),
        attachment({ id: 'unknown', width: undefined, height: undefined }),
      ],
    });
    assert.deepEqual(
      images.map((image) => image.sourceImageId),
      ['edge'],
    );
  });

  it('takes the thumbnails of GIF embeds, by their index, and no other embeds', () => {
    const images = extractImages({
      embeds: [
        {
          type: 'video',
          thumbnail: {
            url: 'https://i.ytimg.com/a.jpg',
            width: 1280,
            height: 720,
          },
        },
        {
          type: 'gifv',
          url: 'https://tenor.com/view/cat',
          thumbnail: {
            url: 'https://media.tenor.co/images/abc/tenor.png',
            width: 640,
            height: 340,
          },
        },
        { type: 'gifv', url: 'https://tenor.com/view/none' },
      ],
    });
    assert.deepEqual(images, [
      {
        sourceImageId: 'embed-1',
        kind: 'gif_embed',
        sourceUrl: 'https://media.tenor.co/images/abc/tenor.png',
        width: 640,
        height: 340,
        contentType: null,
      },
    ]);
  });

  it('returns nothing for a message without either', () => {
    assert.deepEqual(extractImages({}), []);
    assert.deepEqual(extractImages({ attachments: null, embeds: null }), []);
  });
});

describe('imageObjectKey', () => {
  it('is stable for the same message and image', () => {
    const key = imageObjectKey('discord', '42', 'embed-0');
    assert.equal(key, 'discord/42/embed-0');
    assert.equal(imageMasterKey(key), 'discord/42/embed-0/master.webp');
  });
});
