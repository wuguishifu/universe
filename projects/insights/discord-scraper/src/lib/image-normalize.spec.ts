// Run with `nx test insights-discord-scraper` (Node's built-in test runner; Node strips the types).
import sharp, { type Color } from 'sharp';

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import {
  ImageDecodeError,
  MASTER_MAX_SIDE,
  normalizeImage,
  THUMB_MAX_SIDE,
} from './image-normalize.ts';

const solid = (
  width: number,
  height: number,
  background: Color,
  channels: 3 | 4 = 3,
) =>
  sharp({ create: { width, height, channels, background } }).png().toBuffer();

describe('normalizeImage', () => {
  it('scales a big image down to a WebP master and thumbnail', async () => {
    const image = await normalizeImage(
      await solid(4000, 1000, { r: 10, g: 120, b: 200 }),
    );
    assert.equal(image.width, MASTER_MAX_SIDE);
    assert.equal(image.height, MASTER_MAX_SIDE / 4);
    const master = await sharp(image.master).metadata();
    const thumb = await sharp(image.thumb).metadata();
    assert.equal(master.format, 'webp');
    assert.equal(thumb.format, 'webp');
    assert.equal(thumb.width, THUMB_MAX_SIDE);
    assert.equal(
      image.masterSha256,
      createHash('sha256').update(image.master).digest('hex'),
    );
  });

  it('never scales a small image up', async () => {
    const image = await normalizeImage(
      await solid(300, 200, { r: 0, g: 0, b: 0 }),
    );
    assert.deepEqual([image.width, image.height], [300, 200]);
    assert.equal((await sharp(image.thumb).metadata()).width, 300);
  });

  it('lays transparency over white', async () => {
    const image = await normalizeImage(
      await solid(200, 200, { r: 0, g: 0, b: 0, alpha: 0 }, 4),
    );
    const { data, info } = await sharp(image.master)
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 3);
    assert.deepEqual(
      [...data.subarray(0, 3)].map((v) => v > 250),
      [true, true, true],
    );
  });

  it('takes the first frame of an animation', async () => {
    const frames = await Promise.all([
      solid(100, 100, { r: 255, g: 0, b: 0 }),
      solid(100, 100, { r: 0, g: 0, b: 255 }),
    ]);
    const gif = await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer();
    const image = await normalizeImage(gif);
    assert.equal(image.height, 100);
    const { data } = await sharp(image.master)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const [red = 0, , blue = 255] = data.subarray(0, 3);
    assert.ok(red > 200 && blue < 50, 'expected the red first frame');
  });

  it("fails with ImageDecodeError for what isn't an image", async () => {
    await assert.rejects(
      normalizeImage(Buffer.from('not an image')),
      ImageDecodeError,
    );
  });
});
