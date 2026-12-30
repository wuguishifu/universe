// Run with `nx test jankbot-stitcher` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { clipDurationMs, ClipMix, schedulePackets } from './mix.ts';

const packetsAt = (...times: number[]) =>
  times.map((atMs) => ({ atMs, opus: Buffer.alloc(0) }));
const playTimes = (...times: number[]) =>
  schedulePackets(packetsAt(...times)).map(({ atMs }) => atMs);

/** A decoder whose every packet is 20ms of stereo at one level. */
const constant = (level: number) => () => {
  const pcm = Buffer.alloc(960 * 2 * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(level, i);
  return pcm;
};

describe('schedulePackets', () => {
  it('evens out jitter within speech', () => {
    assert.deepEqual(playTimes(0, 35, 38, 61, 80), [0, 20, 40, 60, 80]);
  });

  it('plays a burst after a network hiccup back to back', () => {
    assert.deepEqual(playTimes(0, 90, 91, 92), [0, 20, 40, 60]);
  });

  it('keeps pauses', () => {
    assert.deepEqual(playTimes(500, 520, 1500, 1520), [500, 520, 1500, 1520]);
  });
});

describe('ClipMix', () => {
  it('overlays people talking at once instead of playing them in turn', () => {
    const mix = new ClipMix(1000);
    mix.addSpeaker(packetsAt(0, 20), constant(8192));
    mix.addSpeaker(packetsAt(20, 40), constant(16_384));
    const samples = mix.trimmed();
    assert.equal(clipDurationMs(samples), 60);
    assert.equal(samples[0], 0.25);
    assert.equal(samples[960 * 2], 0.75);
    assert.equal(samples[960 * 4], 0.5);
  });

  it('trims silence from the ends but not between', () => {
    const mix = new ClipMix(5000);
    mix.addSpeaker(packetsAt(1000, 3000), constant(1000));
    assert.equal(clipDurationMs(mix.trimmed()), 2020);
  });

  it('cuts off at the end of the clip', () => {
    const mix = new ClipMix(1000);
    mix.addSpeaker(packetsAt(990), constant(1000));
    assert.equal(clipDurationMs(mix.trimmed()), 10);
  });

  it('leaves a packet it cannot decode silent and carries on', () => {
    const mix = new ClipMix(1000);
    const decode = constant(8192);
    let calls = 0;
    const undecodable = mix.addSpeaker(packetsAt(0, 20, 40), () => {
      if (++calls === 2) throw new Error('Decode error: Invalid packet');
      return decode();
    });
    const samples = mix.trimmed();
    assert.equal(undecodable, 1);
    assert.equal(clipDurationMs(samples), 60);
    assert.equal(samples[960 * 2], 0);
    assert.equal(samples[960 * 4], 0.25);
  });

  it('is empty when nothing could be added', () => {
    const mix = new ClipMix(1000);
    assert.equal(mix.trimmed().length, 0);
  });
});
