// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ProxySpec } from '@projects/clipper-contracts';

import type { Probed, ProbedStream } from '../common/probe.service';

import { proxyProblem } from './proxy-checks.ts';

const spec: ProxySpec = {
  version: 1,
  maxWidth: 854,
  maxHeight: 480,
  fps: 4,
  gop: 8,
  videoKbps: 400,
  maxVideoKbps: 600,
  audioKbps: 64,
  maxBytes: 18 * 1024 * 1024,
  contentType: 'video/mp4',
};

const video: ProbedStream = {
  codecType: 'video',
  codecName: 'h264',
  profile: 'Main',
  width: 854,
  height: 480,
  fps: 4,
  startSec: 0,
  durationSec: 120,
};
const audio: ProbedStream = {
  codecType: 'audio',
  codecName: 'aac',
  channels: 1,
  startSec: 0,
  durationSec: 120.02,
};

function check(
  probed: Partial<Probed> = {},
  { sizeBytes = 6_000_000, clipDurationSec = 120.05 } = {},
) {
  return proxyProblem({
    probed: {
      formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
      startSec: 0,
      durationSec: 120.02,
      streams: [video, audio],
      ...probed,
    },
    spec,
    sizeBytes,
    clipDurationSec,
  });
}

describe('proxyProblem', () => {
  it('takes a proxy made to the spec, with or without audio', () => {
    assert.equal(check(), null);
    assert.equal(check({ streams: [video] }), null);
    assert.equal(
      check({ streams: [{ ...video, width: 640, height: 360 }] }),
      null,
    );
  });

  it('refuses one too big, or not an MP4', () => {
    assert.match(check({}, { sizeBytes: spec.maxBytes + 1 }) ?? '', /bytes/);
    assert.match(check({ formatName: 'matroska,webm' }) ?? '', /not MP4/);
  });

  it('refuses video that is missing, not H.264, too big or too fast', () => {
    assert.match(check({ streams: [audio] }) ?? '', /0 video streams/);
    assert.match(check({ streams: [video, video] }) ?? '', /2 video streams/);
    assert.match(
      check({ streams: [{ ...video, codecName: 'hevc' }] }) ?? '',
      /hevc/,
    );
    assert.match(
      check({ streams: [{ ...video, width: 1280, height: 720 }] }) ?? '',
      /1280x720/,
    );
    assert.match(check({ streams: [{ ...video, fps: 60 }] }) ?? '', /60 fps/);
    assert.match(
      check({ streams: [{ ...video, fps: undefined }] }) ?? '',
      /fps/,
    );
  });

  it('refuses audio that is not one mono AAC track', () => {
    assert.match(
      check({ streams: [video, audio, audio] }) ?? '',
      /2 audio streams/,
    );
    assert.match(
      check({ streams: [video, { ...audio, channels: 2 }] }) ?? '',
      /2 channels/,
    );
    assert.match(
      check({ streams: [video, { ...audio, codecName: 'opus' }] }) ?? '',
      /opus/,
    );
  });

  it("refuses one that doesn't start at 0 or last as long as the clip", () => {
    assert.match(check({ startSec: 0.5 }) ?? '', /starts at 0.500s/);
    assert.match(
      check({ streams: [{ ...video, startSec: 0.25 }, audio] }) ?? '',
      /starts at/,
    );
    assert.equal(
      check({ streams: [{ ...video, startSec: 0.05 }, audio] }),
      null,
    );
    assert.match(check({ durationSec: 118 }) ?? '', /118.00s long/);
    assert.equal(check({ durationSec: 119.7 }), null);
  });
});
