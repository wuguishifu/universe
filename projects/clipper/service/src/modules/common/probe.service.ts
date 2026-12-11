import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';

import path from 'path';

import { ProcessError, runProcess } from '@libs/nest-core';

import { EnvironmentService } from '../../config/environment';

/** A proxy is a few MB; an original is read over HTTP, but only its headers. */
const PROBE_TIMEOUT_MS = 30_000;

export type ProbedStream = {
  codecType: 'video' | 'audio' | 'other';
  codecName: string;
  profile?: string;
  width?: number;
  height?: number;
  /** Frames a second, from `avg_frame_rate`. */
  fps?: number;
  channels?: number;
  /** When the stream starts, in seconds. */
  startSec?: number;
  durationSec?: number;
};

export type Probed = {
  formatName: string;
  /** When the file starts, in seconds: its earliest stream's start. */
  startSec: number;
  durationSec: number;
  streams: ProbedStream[];
};

/**
 * Reads what's in a media file with ffprobe: a recorder's proxy before it's trusted, or an
 * original's real length. ffprobe comes with ffmpeg, so it's looked for next to it unless
 * FFPROBE_PATH says where. Without it, `available` is false and nothing can be probed.
 */
@Injectable()
export class ProbeService implements OnModuleInit {
  private readonly logger = new Logger(ProbeService.name);
  /** Null if it isn't set and ffmpeg's name doesn't say where it is. */
  readonly command: string | null;
  available = false;

  constructor(environmentService: EnvironmentService) {
    const { ffprobePath, ffmpegPath } = environmentService.environment;
    this.command = ffprobePath ?? ffprobeNextTo(ffmpegPath);
  }

  async onModuleInit() {
    if (this.command === null) {
      this.logger.warn(
        "FFMPEG_PATH's name has no 'ffmpeg' to swap for ffprobe, so recorders' proxies are refused; set FFPROBE_PATH",
      );
      return;
    }
    try {
      await runProcess(this.command, ['-version'], { timeoutMs: 10_000 });
      this.available = true;
      this.logger.log(`Using ffprobe at ${this.command}`);
    } catch (error) {
      // Recorders' proxies are refused without it, and the pipeline makes its own.
      this.logger.warn(
        `Can't run ffprobe at ${this.command}, so recorders' proxies are refused: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * @throws UnreadableMediaError if ffprobe can't make sense of `input` (a path or URL); anything
   * else if it isn't available, can't be run, or times out.
   */
  async probe(input: string): Promise<Probed> {
    if (!this.available || this.command === null) {
      throw new Error('ffprobe is not available');
    }
    let stdout: string;
    try {
      stdout = await runProcess(
        this.command,
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          input,
        ],
        { timeoutMs: PROBE_TIMEOUT_MS },
      );
    } catch (error) {
      // It ran and gave up on the file: a verdict on the file, not on ffprobe.
      if (error instanceof ProcessError && error.exitCode !== undefined) {
        throw new UnreadableMediaError(error.message);
      }
      throw error;
    }
    try {
      return parseProbe(stdout);
    } catch (error) {
      throw new UnreadableMediaError(
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

/** ffprobe ran, but couldn't make sense of the file. */
export class UnreadableMediaError extends Error {}

/**
 * ffprobe's path, if it's beside ffmpeg: its name swapped in for ffmpeg's, keeping the rest as
 * written, so `./ffmpeg` gives `./ffprobe` and a bare `ffmpeg` (found on the PATH) a bare `ffprobe`.
 */
export function ffprobeNextTo(ffmpegPath: string): string | null {
  const name = path.basename(ffmpegPath);
  // Otherwise it would be ffmpeg itself, which answers `-version` too.
  if (!/ffmpeg/i.test(name)) return null;
  const dir = ffmpegPath.slice(0, ffmpegPath.length - name.length);
  return dir + name.replace(/ffmpeg/i, 'ffprobe');
}

/** What's read of ffprobe's JSON; it has much more, which is ignored. */
const rawProbeSchema = z.object({
  format: z
    .object({
      format_name: z.string().optional(),
      start_time: z.string().optional(),
      duration: z.string().optional(),
    })
    .optional(),
  streams: z
    .object({
      codec_type: z.string().optional(),
      codec_name: z.string().optional(),
      profile: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      avg_frame_rate: z.string().optional(),
      channels: z.number().optional(),
      start_time: z.string().optional(),
      duration: z.string().optional(),
    })
    .array()
    .optional(),
});

export function parseProbe(json: string): Probed {
  const raw = rawProbeSchema.parse(JSON.parse(json));
  const durationSec = num(raw.format?.duration);
  if (durationSec === undefined) throw new Error('ffprobe found no duration');
  return {
    formatName: raw.format?.format_name ?? '',
    startSec: num(raw.format?.start_time) ?? 0,
    durationSec,
    streams: (raw.streams ?? []).map((stream) => ({
      codecType:
        stream.codec_type === 'video' || stream.codec_type === 'audio'
          ? stream.codec_type
          : 'other',
      codecName: stream.codec_name ?? '',
      profile: stream.profile,
      width: stream.width,
      height: stream.height,
      fps: rate(stream.avg_frame_rate),
      channels: stream.channels,
      startSec: num(stream.start_time),
      durationSec: num(stream.duration),
    })),
  };
}

function num(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** `30000/1001` → 29.97; `0/0` (unknown) → undefined. */
function rate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const [n, d] = value.split('/').map(Number);
  if (n === undefined || !Number.isFinite(n)) return undefined;
  if (d === undefined) return n;
  return d > 0 && Number.isFinite(d) ? n / d : undefined;
}
