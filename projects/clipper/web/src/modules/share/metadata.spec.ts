// Run with `nx test clipper-web` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  privateMetadata,
  shareMetadata,
  type ShareForMetadata,
} from './metadata.ts';
import { formatRecordedDate, shareDescription, sharePath } from './site.ts';

const origin = 'https://clips.example.com';
const cut: ShareForMetadata = {
  cutId: 'cut1',
  title: 'bro landed straight on his face',
  game: 'ARC Raiders',
  displayName: 'alice',
  recordedAt: '2025-12-23T20:06:19.004',
  width: 2560,
  height: 1440,
  embed: null,
};

describe('shareMetadata', () => {
  const metadata = shareMetadata(cut, origin, null);

  it("plays the video from the page's stable link, at its size", () => {
    const [video] = [metadata.openGraph?.videos].flat();
    assert.deepEqual(video, {
      url: 'https://clips.example.com/clips/cut1/embed.mp4',
      secureUrl: 'https://clips.example.com/clips/cut1/embed.mp4',
      type: 'video/mp4',
      width: 2560,
      height: 1440,
    });
  });

  it('plays the video from the media embed service when there is one', () => {
    const withService = shareMetadata(
      cut,
      origin,
      'https://media.example.com/',
    );
    const [video] = [withService.openGraph?.videos].flat();
    assert.ok(video && typeof video === 'object');
    assert.equal(
      video.url,
      'https://media.example.com/embeds/clipper/cut1.mp4',
    );
    assert.equal(
      video.secureUrl,
      'https://media.example.com/embeds/clipper/cut1.mp4',
    );
    const [player] = [withService.twitter?.players].flat();
    assert.ok(player && typeof player === 'object');
    assert.equal(
      player.streamUrl,
      'https://media.example.com/embeds/clipper/cut1.mp4',
    );
    // The thumbnail still goes through the page: Discord's image proxy follows redirects.
    const [image] = [withService.openGraph?.images].flat();
    assert.ok(image && typeof image === 'object' && 'url' in image);
    assert.equal(
      image.url,
      'https://clips.example.com/clips/cut1/thumbnail.jpg',
    );
  });

  it('plays the embed at its size, and keeps the thumbnail at the cut’s', () => {
    const withEmbed = shareMetadata(
      {
        ...cut,
        width: 3840,
        height: 2160,
        embed: { width: 1280, height: 720 },
      },
      origin,
      null,
    );
    const [video] = [withEmbed.openGraph?.videos].flat();
    assert.ok(video && typeof video === 'object');
    assert.equal(video.width, 1280);
    assert.equal(video.height, 720);
    const [image] = [withEmbed.openGraph?.images].flat();
    assert.ok(image && typeof image === 'object' && 'width' in image);
    assert.equal(image.width, 1280);
  });

  it('shows the thumbnail at the size clipper-service made it', () => {
    const [image] = [metadata.openGraph?.images].flat();
    assert.deepEqual(image, {
      url: 'https://clips.example.com/clips/cut1/thumbnail.jpg',
      width: 1280,
      height: 720,
    });
  });

  it('names the site, and says what, who and when', () => {
    assert.equal(metadata.openGraph?.siteName, 'clips.wuguishifu.dev');
    assert.equal(metadata.title, cut.title);
    assert.equal(metadata.description, 'ARC Raiders · alice · Dec 23, 2025');
  });

  it("falls back to 16:9 for a cut whose file isn't made yet", () => {
    const [video] = [
      shareMetadata({ ...cut, width: null, height: null }, origin, null)
        .openGraph?.videos,
    ].flat();
    assert.ok(video && typeof video === 'object');
    assert.equal(video.width, 1280);
    assert.equal(video.height, 720);
  });
});

describe('privateMetadata', () => {
  it('has no video, only the private card', () => {
    const metadata = privateMetadata(origin);
    assert.equal(metadata.openGraph?.videos, undefined);
    assert.equal(metadata.title, 'This clip is private');
    const [image] = [metadata.openGraph?.images].flat();
    assert.ok(image && typeof image === 'object' && 'url' in image);
    assert.equal(image.url, 'https://clips.example.com/private-clip.png');
  });
});

describe('site', () => {
  it('reads a recording time as written, without converting it', () => {
    // 23:30 local on the 31st stays the 31st whatever this machine's time zone.
    assert.equal(formatRecordedDate('2025-12-31T23:30:00'), 'Dec 31, 2025');
    assert.equal(formatRecordedDate('not a date'), null);
  });

  it('leaves out what isn’t known', () => {
    assert.equal(
      shareDescription({ game: null, displayName: 'alice', recordedAt: null }),
      'alice',
    );
  });

  it('carries the visibility version in share links', () => {
    assert.equal(sharePath('cut1', 3), '/clips/cut1?v=3');
  });
});
