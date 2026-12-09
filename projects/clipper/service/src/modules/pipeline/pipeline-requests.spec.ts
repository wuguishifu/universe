// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// The packages' entries can't load on Node's type stripping (extensionless imports, and bullmq);
// these files only import zod, so the worker's own request validation runs here as it is.
// eslint-disable-next-line @nx/enforce-module-boundaries
import { ffmpegRequestSchema } from '../../../../../../platform/ffmpeg/contracts/src/lib/job.ts';
// eslint-disable-next-line @nx/enforce-module-boundaries
import { PROXY } from '../../../../contracts/src/lib/clips.ts';

import {
  cutIndex,
  cutOutputName,
  cutRequest,
  embedMaxrate,
  embedOutputName,
  PRESETS,
  proxyRequest,
  thumbnailOutputName,
} from './pipeline-requests.ts';

const raw = { bucket: 'clipper', key: 'raw/abc.mp4' };

function stepArgs(request: { steps: { args: string[] }[] }, index = 0) {
  const step = request.steps[index];
  assert.ok(step, `no step ${index}`);
  return step.args;
}

function argAfter(args: string[], flag: string): string {
  const value = args[args.indexOf(flag) + 1];
  assert.ok(value, `no ${flag}`);
  return value;
}

describe('proxyRequest', () => {
  it('is a valid request', () => {
    const request = proxyRequest({
      raw,
      proxy: { bucket: 'clipper', key: 'proxies/abc.mp4' },
      durationSec: 120,
    });
    assert.ok(ffmpegRequestSchema.safeParse(request).success);
    assert.deepEqual(Object.keys(request.outputs), ['proxy']);
  });

  it('keeps to PROXY', () => {
    assert.equal(PRESETS.proxy.fps, PROXY.fps);
    assert.ok(PRESETS.proxy.targetBytes < PROXY.maxBytes);
  });

  it('only hears the first audio track, and is fine without one', () => {
    const args = stepArgs(
      proxyRequest({
        raw,
        proxy: { bucket: 'clipper', key: 'proxies/abc.mp4' },
        durationSec: 120,
      }),
    );
    assert.ok(args.includes('0:a:0?'));
    assert.ok(!args.some((arg) => arg.includes('amix')));
  });

  it('turns the bitrate down for long clips, and refuses ones too long to fit', () => {
    const bitrate = (durationSec: number) =>
      argAfter(
        stepArgs(
          proxyRequest({
            raw,
            proxy: { bucket: 'clipper', key: 'proxies/abc.mp4' },
            durationSec,
          }),
        ),
        '-b:v',
      );
    assert.equal(bitrate(120), '400k');
    assert.ok(Number.parseInt(bitrate(600)) < 400);
    assert.throws(
      () =>
        proxyRequest({
          raw,
          proxy: { bucket: 'clipper', key: 'proxies/abc.mp4' },
          durationSec: 60 * 60,
        }),
      /too long/,
    );
  });
});

describe('cutRequest', () => {
  const request = cutRequest({
    raw,
    durationSec: 120,
    segments: [
      { startSec: 0.2, endSec: 10 },
      { startSec: 100, endSec: 119.8 },
    ],
    output: (i) => ({
      video: { bucket: 'clipper', key: `cuts/abc/run/${i}.mp4` },
      embed: { bucket: 'clipper', key: `cuts/abc/run/${i}-embed.mp4` },
      thumbnail: { bucket: 'clipper', key: `cuts/abc/run/${i}.jpg` },
    }),
  });

  /** The args for one of a step's outputs: after the output before it, up to its own. */
  function outputArgs(index: number, name: string, previous: string) {
    const args = stepArgs(request, index);
    return args.slice(
      args.indexOf(`{{ out:${previous} }}`) + 1,
      args.indexOf(`{{ out:${name} }}`) + 1,
    );
  }

  it('is a valid request with a step, a cut, an embed and a thumbnail per segment', () => {
    assert.ok(ffmpegRequestSchema.safeParse(request).success);
    assert.deepEqual(Object.keys(request.outputs), [
      'cut0',
      'embed0',
      'thumbnail0',
      'cut1',
      'embed1',
      'thumbnail1',
    ]);
    assert.equal(request.steps.length, 2);
    assert.equal(request.outputs['cut1']?.key, 'cuts/abc/run/1.mp4');
    assert.equal(request.outputs['embed1']?.key, 'cuts/abc/run/1-embed.mp4');
    assert.equal(request.outputs['embed1']?.contentType, 'video/mp4');
    assert.equal(request.outputs['thumbnail1']?.key, 'cuts/abc/run/1.jpg');
    assert.equal(request.outputs['thumbnail1']?.contentType, 'image/jpeg');
  });

  it("takes the thumbnail from the middle of the moment, counted from the cut's start", () => {
    // Segment 1 is 100-119.8s, cut from 99.5s: its middle, 109.9s, is 10.4s in.
    const thumbnailArgs = outputArgs(
      1,
      thumbnailOutputName(1),
      embedOutputName(1),
    );
    assert.equal(argAfter(thumbnailArgs, '-ss'), '10.400');
    assert.equal(argAfter(thumbnailArgs, '-frames:v'), '1');
    assert.equal(thumbnailArgs.at(-1), `{{ out:${thumbnailOutputName(1)} }}`);
  });

  it('pads each moment, within the clip', () => {
    const range = (i: number) => {
      const args = stepArgs(request, i);
      return [argAfter(args, '-ss'), argAfter(args, '-to')];
    };
    assert.deepEqual(range(0), ['0.000', '10.500']);
    assert.deepEqual(range(1), ['99.500', '120.000']);
  });

  it('cuts exactly the moment without padding, as a cut by hand asks', () => {
    const exact = cutRequest({
      raw,
      durationSec: 120,
      segments: [{ startSec: 12.25, endSec: 30.5 }],
      padSec: 0,
      output: () => ({ video: raw, embed: raw, thumbnail: raw }),
    });
    const args = stepArgs(exact);
    assert.deepEqual(
      [argAfter(args, '-ss'), argAfter(args, '-to')],
      ['12.250', '30.500'],
    );
  });

  it('keeps every audio track in the cut', () => {
    const cutArgs = outputArgs(0, cutOutputName(0), 'none');
    assert.ok(cutArgs.includes('0:a?'));
  });

  it('makes the embed 720p H.264 with only the first audio track', () => {
    const embedArgs = outputArgs(0, embedOutputName(0), cutOutputName(0));
    assert.ok(embedArgs.includes('0:a:0?'));
    assert.ok(!embedArgs.includes('0:a?'));
    assert.equal(argAfter(embedArgs, '-c:v'), 'libx264');
    assert.match(argAfter(embedArgs, '-vf'), /min\(ih,720\)/);
    assert.equal(argAfter(embedArgs, '-maxrate'), `${embedMaxrate(10.5)}k`);
  });

  it('needs a segment', () => {
    assert.throws(
      () =>
        cutRequest({
          raw,
          durationSec: 120,
          segments: [],
          output: () => ({ video: raw, embed: raw, thumbnail: raw }),
        }),
      /No segments/,
    );
  });
});

describe('embedMaxrate', () => {
  it("doesn't hold short cuts back, caps long ones to fit, and has a floor", () => {
    // A 10s cut's budget is far above what CRF 22 asks for at 720p.
    assert.ok(embedMaxrate(10) > 8000);
    const fortySec = embedMaxrate(40);
    const bytes = ((fortySec + PRESETS.embed.audioKbps) * 1000 * 40) / 8;
    assert.ok(bytes <= PRESETS.embed.targetBytes);
    assert.equal(embedMaxrate(10 * 60), PRESETS.embed.minMaxrateKbps);
  });
});

describe('cut output names', () => {
  it('round-trip', () => {
    assert.equal(cutIndex(cutOutputName(2)), 2);
    assert.equal(cutIndex(embedOutputName(2)), undefined);
    assert.equal(cutIndex(thumbnailOutputName(2)), undefined);
    assert.equal(cutIndex('proxy'), undefined);
  });
});
