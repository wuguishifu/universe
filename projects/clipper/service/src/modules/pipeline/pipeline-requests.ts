// Only type imports (which Node strips), so the spec can run this file on Node's type stripping.
import type { FfmpegRequest } from '@platform/ffmpeg-contracts';
import type { Segment } from '@projects/clipper-contracts';

type S3Location = { bucket: string; key: string };

/**
 * How the pipeline encodes. Proxies have to stay within PROXY (projects/clipper/contracts'
 * clips.ts, checked by the spec): Gemini sees them inline, and runs can ask for up to its fps.
 */
export const PRESETS = {
  proxy: {
    maxWidth: 854,
    maxHeight: 480,
    fps: 4,
    /** A keyframe every 2s, so trimming the proxy never has to start far from where it's asked. */
    gop: 8,
    videoKbps: 400,
    audioKbps: 64,
    /** Long clips get a lower video bitrate so they still fit; this is what that aims for. */
    targetBytes: 15 * 1024 * 1024,
    /** Below this the frames are mush, so the clip is too long to proxy. */
    minVideoKbps: 100,
  },
  cut: {
    /** Added before and after each moment, so it doesn't start or end abruptly. */
    padSec: 0.5,
    /** VideoToolbox's constant quality (1-100), at the original's resolution and frame rate. */
    quality: 65,
    audioKbps: 192,
  },
} as const;

/**
 * Gemini's copy of the original: small, the original's timeline, and only its first audio track.
 * Recordings put a mix of every source first (players play the first track), so that's what's
 * heard; mixing every track would count the sources the mix already has twice.
 *
 * @throws if the clip is too long for a proxy Gemini can take inline.
 */
export function proxyRequest({
  raw,
  proxy,
  durationSec,
}: {
  raw: S3Location;
  proxy: S3Location;
  durationSec: number;
}): FfmpegRequest {
  const { proxy: preset } = PRESETS;
  const budgetKbps = (preset.targetBytes * 8) / 1000 / durationSec;
  const videoKbps = Math.min(
    preset.videoKbps,
    Math.floor(budgetKbps - preset.audioKbps),
  );
  if (videoKbps < preset.minVideoKbps) {
    throw new Error(
      `${Math.round(durationSec)}s is too long for an inline proxy (it would need ${videoKbps}kbps video)`,
    );
  }
  const scale = `scale=w='min(iw,${preset.maxWidth})':h='min(ih,${preset.maxHeight})':force_original_aspect_ratio=decrease:force_divisible_by=2`;

  return {
    inputs: { raw: { type: 's3', ...raw } },
    outputs: { proxy: { type: 's3', ...proxy, contentType: 'video/mp4' } },
    steps: [
      {
        // prettier-ignore
        args: [
          '-hwaccel', 'videotoolbox',
          '-i', '{{ in:raw }}',
          // `?`: a recording can have no audio.
          '-map', '0:v:0', '-map', '0:a:0?',
          '-vf', `fps=${preset.fps},${scale},format=yuv420p`,
          '-c:v', 'h264_videotoolbox', '-b:v', `${videoKbps}k`, '-profile:v', 'main',
          '-maxrate', `${Math.round(videoKbps * 1.5)}k`, '-bufsize', `${videoKbps * 3}k`,
          '-g', String(preset.gop),
          '-c:a', 'aac', '-b:a', `${preset.audioKbps}k`, '-ac', '1',
          '-sn', '-dn', '-map_metadata', '-1',
          '-movflags', '+faststart',
          '{{ out:proxy }}',
        ],
        expectedDurationMs: durationSec * 1000,
      },
    ],
  };
}

/**
 * Cuts each segment out of the original, a step and an output (`cutOutputName(i)`) each. Video is
 * re-encoded so a cut starts exactly where it should rather than on a keyframe; every audio track
 * is kept, in order, so the mix stays first.
 */
export function cutRequest({
  raw,
  durationSec,
  segments,
  output,
}: {
  raw: S3Location;
  durationSec: number;
  segments: Pick<Segment, 'startSec' | 'endSec'>[];
  output: (index: number) => S3Location;
}): FfmpegRequest {
  if (segments.length === 0) throw new Error('No segments to cut');
  const { cut: preset } = PRESETS;
  const outputs: FfmpegRequest['outputs'] = {};
  const steps: FfmpegRequest['steps'] = segments.map((segment, index) => {
    const startSec = Math.max(0, segment.startSec - preset.padSec);
    const endSec = Math.min(durationSec, segment.endSec + preset.padSec);
    const name = cutOutputName(index);
    outputs[name] = { type: 's3', ...output(index), contentType: 'video/mp4' };
    return {
      // prettier-ignore
      args: [
        '-ss', startSec.toFixed(3), '-to', endSec.toFixed(3),
        '-hwaccel', 'videotoolbox',
        '-i', '{{ in:raw }}',
        '-map', '0:v:0', '-map', '0:a?',
        '-c:v', 'h264_videotoolbox', '-q:v', String(preset.quality), '-profile:v', 'high',
        '-c:a', 'aac', '-b:a', `${preset.audioKbps}k`,
        '-movflags', '+faststart',
        `{{ out:${name} }}`,
      ],
      expectedDurationMs: (endSec - startSec) * 1000,
    };
  });
  return { inputs: { raw: { type: 's3', ...raw } }, outputs, steps };
}

export function cutOutputName(index: number): string {
  return `cut${index}`;
}

/** The segment a cut output is of, or undefined for any other name. */
export function cutIndex(outputName: string): number | undefined {
  const match = /^cut(\d+)$/.exec(outputName);
  return match ? Number(match[1]) : undefined;
}
