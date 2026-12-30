import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { stat } from 'fs/promises';

import { runProcess } from '@libs/nest-core';

import { EnvironmentService } from '../../config/environment';

const ENCODE_TIMEOUT_MS = 5 * 60 * 1000;

const BYTES_PER_SAMPLE = { s16le: 2, f32le: 4 } as const;

/** What's in the PCM file, and how to encode it. */
export interface EncodeOptions {
  sampleFormat: keyof typeof BYTES_PER_SAMPLE;
  sampleRate: number;
  channels: number;
  /** As ffmpeg takes it, e.g. `32k`. */
  bitrate: string;
  /** An ffmpeg audio filter to run first. */
  filter?: string;
}

@Injectable()
export class EncoderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EncoderService.name);
  private readonly abortController = new AbortController();

  constructor(private readonly environmentService: EnvironmentService) {}

  /**
   * ffmpeg is mounted from the host rather than part of the image, so check it's there and can
   * encode Opus before taking jobs, instead of failing the first session that ends.
   */
  async onModuleInit() {
    const { ffmpegPath } = this.environmentService.environment;
    let encoders: string;
    try {
      encoders = await runProcess(ffmpegPath, ['-hide_banner', '-encoders'], {
        timeoutMs: 10_000,
      });
    } catch (error) {
      throw new Error(
        `Can't run ffmpeg at FFMPEG_PATH=${ffmpegPath} (is it mounted?): ${error instanceof Error ? error.message : error}`,
        { cause: error },
      );
    }
    if (!/\blibopus\b/.test(encoders)) {
      throw new Error(`ffmpeg at ${ffmpegPath} was built without libopus`);
    }
    this.logger.log(`Using ffmpeg at ${ffmpegPath}`);
  }

  onModuleDestroy() {
    this.abortController.abort();
  }

  /**
   * Encodes a file of raw PCM as Ogg Opus, which Discord and browsers play inline, next to it.
   * Returns the new file's path. Both stay on disk, however long the audio.
   */
  async encodeOggOpus(
    pcmPath: string,
    { sampleFormat, sampleRate, channels, bitrate, filter }: EncodeOptions,
  ): Promise<string> {
    const outputPath = pcmPath.replace(/\.pcm$/, '') + '.ogg';
    const { size } = await stat(pcmPath);
    const durationMs =
      (size / BYTES_PER_SAMPLE[sampleFormat] / channels / sampleRate) * 1000;

    // prettier-ignore
    await runProcess(
      this.environmentService.environment.ffmpegPath,
      [
        '-hide_banner', '-loglevel', 'error',
        '-f', sampleFormat, '-ar', String(sampleRate), '-ac', String(channels), '-i', pcmPath,
        ...(filter ? ['-af', filter] : []),
        '-c:a', 'libopus', '-b:a', bitrate,
        '-y', outputPath,
      ],
      {
        // libopus runs far faster than real time; this only catches a stuck ffmpeg.
        timeoutMs: Math.max(ENCODE_TIMEOUT_MS, durationMs / 4),
        signal: this.abortController.signal,
      },
    );
    return outputPath;
  }
}
