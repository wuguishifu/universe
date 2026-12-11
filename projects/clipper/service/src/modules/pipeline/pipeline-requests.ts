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
    /**
     * Added before and after each moment the analysis found, so it doesn't start or end abruptly.
     * A cut by hand has none: its owner chose its frames.
     */
    padSec: 0.5,
    /** VideoToolbox's constant quality (1-100), at the original's resolution and frame rate. */
    quality: 65,
    audioKbps: 192,
  },
  embed: {
    /**
     * What link previews play inline, so it has to load quickly: Discord struggles with the cut's
     * size. 720p at the original's frame rate; never upscaled.
     */
    maxWidth: 1280,
    maxHeight: 720,
    /**
     * libx264, not VideoToolbox: at the same quality its files are about half the size, and at
     * this size it keeps up with decoding the original.
     */
    preset: 'slow',
    crf: 22,
    audioKbps: 128,
    /**
     * Long cuts get their bitrate capped so they stay about this size; short ones never reach the
     * cap, so their quality is the CRF's alone.
     */
    targetBytes: 15 * 1024 * 1024,
    /** The cap never goes below this, so a very long cut gets bigger rather than blocky. */
    minMaxrateKbps: 2000,
  },
  thumbnail: {
    /** Wide enough for Discord's large preview; never upscaled. */
    maxWidth: 1280,
    /** JPEG quality, 2 (best) to 31. */
    quality: 3,
  },
} as const;

/**
 * The proxy's video bitrate for a clip this long: PRESETS.proxy's, or less so a long clip still
 * fits its target size.
 *
 * @throws if the clip is too long for a proxy Gemini can take inline.
 */
export function proxyVideoKbps(durationSec: number): number {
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
  return videoKbps;
}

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
  const videoKbps = proxyVideoKbps(durationSec);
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
 * Cuts each segment out of the original, a step and three outputs (`cutOutputName(i)`,
 * `embedOutputName(i)` and `thumbnailOutputName(i)`) each, all from one decode. Video is
 * re-encoded so a cut starts exactly where it should rather than on a keyframe; every audio track
 * is kept, in order, so the mix stays first. The embed is a small copy for link previews, with
 * only the mix (players only play the first track). The thumbnail is the frame in the middle of
 * the moment (the padding aside). Each moment gets `padSec` either side, within the original.
 */
export function cutRequest({
  raw,
  durationSec,
  segments,
  padSec = PRESETS.cut.padSec,
  output,
}: {
  raw: S3Location;
  durationSec: number;
  segments: Pick<Segment, 'startSec' | 'endSec'>[];
  padSec?: number;
  output: (index: number) => {
    video: S3Location;
    embed: S3Location;
    thumbnail: S3Location;
  };
}): FfmpegRequest {
  if (segments.length === 0) throw new Error('No segments to cut');
  const { cut: preset, embed, thumbnail } = PRESETS;
  const embedScale = `scale=w='min(iw,${embed.maxWidth})':h='min(ih,${embed.maxHeight})':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`;
  const outputs: FfmpegRequest['outputs'] = {};
  const steps: FfmpegRequest['steps'] = segments.map((segment, index) => {
    const startSec = Math.max(0, segment.startSec - padSec);
    const endSec = Math.min(durationSec, segment.endSec + padSec);
    // Output seeking counts from the cut's start, which is the input's after `-ss`.
    const thumbnailSec = (segment.startSec + segment.endSec) / 2 - startSec;
    const files = output(index);
    const cutName = cutOutputName(index);
    const embedName = embedOutputName(index);
    const thumbnailName = thumbnailOutputName(index);
    const embedMaxrateKbps = embedMaxrate(endSec - startSec);
    outputs[cutName] = { type: 's3', ...files.video, contentType: 'video/mp4' };
    outputs[embedName] = {
      type: 's3',
      ...files.embed,
      contentType: 'video/mp4',
    };
    outputs[thumbnailName] = {
      type: 's3',
      ...files.thumbnail,
      contentType: 'image/jpeg',
    };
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
        `{{ out:${cutName} }}`,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', `${embedScale},format=yuv420p`,
        '-c:v', 'libx264', '-preset', embed.preset, '-crf', String(embed.crf), '-profile:v', 'high',
        '-maxrate', `${embedMaxrateKbps}k`, '-bufsize', `${embedMaxrateKbps * 2}k`,
        '-c:a', 'aac', '-b:a', `${embed.audioKbps}k`, '-ac', '2',
        '-movflags', '+faststart',
        `{{ out:${embedName} }}`,
        '-map', '0:v:0',
        '-ss', Math.max(0, thumbnailSec).toFixed(3), '-frames:v', '1',
        '-vf', `scale='min(${thumbnail.maxWidth},iw)':-2`,
        '-q:v', String(thumbnail.quality),
        `{{ out:${thumbnailName} }}`,
      ],
      expectedDurationMs: (endSec - startSec) * 1000,
    };
  });
  return { inputs: { raw: { type: 's3', ...raw } }, outputs, steps };
}

/**
 * The embed's bitrate cap, in kbps: what keeps a cut of `durationSec` within the embed's target
 * size, but never below its floor.
 */
export function embedMaxrate(durationSec: number): number {
  const { embed } = PRESETS;
  const budgetKbps = (embed.targetBytes * 8) / 1000 / durationSec;
  return Math.max(
    embed.minMaxrateKbps,
    Math.floor(budgetKbps - embed.audioKbps),
  );
}

export function cutOutputName(index: number): string {
  return `cut${index}`;
}

export function embedOutputName(index: number): string {
  return `embed${index}`;
}

export function thumbnailOutputName(index: number): string {
  return `thumbnail${index}`;
}

/** The segment a cut output is of, or undefined for any other name. */
export function cutIndex(outputName: string): number | undefined {
  const match = /^cut(\d+)$/.exec(outputName);
  return match ? Number(match[1]) : undefined;
}
