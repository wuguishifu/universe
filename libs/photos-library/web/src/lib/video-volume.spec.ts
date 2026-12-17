// Run with `nx test photos-library-web` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { rememberVolume, VIDEO_VOLUME_KEY } from './video-volume';

function memoryStorage(initial?: string) {
  const items = new Map<string, string>();
  if (initial !== undefined) items.set(VIDEO_VOLUME_KEY, initial);
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

/** As much of a video as the volume needs. */
function fakeVideo() {
  return Object.assign(new EventTarget(), { volume: 1, muted: false });
}

function change(
  video: ReturnType<typeof fakeVideo>,
  volume: number,
  muted = false,
) {
  video.volume = volume;
  video.muted = muted;
  video.dispatchEvent(new Event('volumechange'));
}

describe('rememberVolume', () => {
  it('starts each video at the volume the last one was left at', () => {
    const storage = memoryStorage();
    const first = fakeVideo();
    rememberVolume(first, storage);
    assert.equal(first.volume, 1);
    change(first, 0.5);

    const second = fakeVideo();
    rememberVolume(second, storage);
    assert.equal(second.volume, 0.5);
    assert.equal(second.muted, false);
    change(second, 0.2, true);

    const third = fakeVideo();
    rememberVolume(third, storage);
    assert.equal(third.volume, 0.2);
    assert.equal(third.muted, true);
  });

  it('keeps separate volumes in separate storage', () => {
    const video = fakeVideo();
    rememberVolume(video, memoryStorage());
    change(video, 0.5);

    const elsewhere = fakeVideo();
    rememberVolume(elsewhere, memoryStorage());
    assert.equal(elsewhere.volume, 1);
  });

  it('stops remembering once cleaned up', () => {
    const storage = memoryStorage();
    const video = fakeVideo();
    const cleanUp = rememberVolume(video, storage);
    cleanUp?.();
    change(video, 0.5);
    assert.equal(storage.getItem(VIDEO_VOLUME_KEY), null);
  });

  it('leaves the video as it is for junk', () => {
    for (const raw of [
      '',
      'nope',
      '42',
      'null',
      '[]',
      '{"volume":3,"muted":"yes"}',
      '{"volume":"loud"}',
    ]) {
      const video = fakeVideo();
      rememberVolume(video, memoryStorage(raw));
      assert.equal(video.volume, 1, raw);
      assert.equal(video.muted, false, raw);
    }
  });

  it('works without storage, or when it throws', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    for (const storage of [null, { getItem: blocked, setItem: blocked }]) {
      const video = fakeVideo();
      rememberVolume(video, storage);
      change(video, 0.5);
      assert.equal(video.volume, 0.5);
    }
  });
});
