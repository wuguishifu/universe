// Only type imports (which Node strips), so the spec can run this file on Node's type stripping.
import type { ProxySpec } from '@projects/clipper-contracts';

import type { Probed } from '../common/probe.service';

/** How far a recorder's proxy may start after 0s, or end from the clip's length. */
export const PROXY_TOLERANCE = { startSec: 0.1, durationSec: 0.5 } as const;

/**
 * Why a recorder's proxy can't stand in for the pipeline's, or null if it can: it has to be an
 * MP4 within the spec, with one H.264 video stream (and at most one mono AAC one) that starts at
 * the original's first frame and lasts as long as the clip, since what Gemini finds in it is cut
 * from the original at the same times.
 */
export function proxyProblem({
  probed,
  spec,
  sizeBytes,
  clipDurationSec,
}: {
  probed: Probed;
  spec: ProxySpec;
  sizeBytes: number;
  clipDurationSec: number;
}): string | null {
  if (sizeBytes > spec.maxBytes) {
    return `it's ${sizeBytes} bytes, over ${spec.maxBytes}`;
  }
  if (!probed.formatName.split(',').includes('mp4')) {
    return `it's ${probed.formatName || 'an unknown format'}, not MP4`;
  }
  const video = probed.streams.filter((s) => s.codecType === 'video');
  const audio = probed.streams.filter((s) => s.codecType === 'audio');
  if (video.length !== 1) return `it has ${video.length} video streams`;
  const [stream] = video;
  if (!stream) return 'it has no video stream';
  if (stream.codecName !== 'h264') return `its video is ${stream.codecName}`;
  if (
    stream.width === undefined ||
    stream.height === undefined ||
    stream.width > spec.maxWidth ||
    stream.height > spec.maxHeight
  ) {
    return `its video is ${stream.width ?? '?'}x${stream.height ?? '?'}, over ${spec.maxWidth}x${spec.maxHeight}`;
  }
  if (
    stream.fps === undefined ||
    stream.fps <= 0 ||
    stream.fps > spec.fps + 0.01
  ) {
    return `its video is ${stream.fps ?? '?'} fps, not up to ${spec.fps}`;
  }
  if (audio.length > 1) return `it has ${audio.length} audio streams`;
  const [sound] = audio;
  if (sound && (sound.codecName !== 'aac' || sound.channels !== 1)) {
    return `its audio is ${sound.codecName} with ${sound.channels ?? '?'} channels, not mono AAC`;
  }
  const starts = [
    probed.startSec,
    ...probed.streams.map((s) => s.startSec ?? 0),
  ];
  const latest = Math.max(...starts.map((s) => Math.abs(s)));
  if (latest > PROXY_TOLERANCE.startSec) {
    return `it starts at ${latest.toFixed(3)}s, not 0`;
  }
  const off = Math.abs(probed.durationSec - clipDurationSec);
  if (off > PROXY_TOLERANCE.durationSec) {
    return `it's ${probed.durationSec.toFixed(2)}s long, but the clip is ${clipDurationSec.toFixed(2)}s`;
  }
  return null;
}
