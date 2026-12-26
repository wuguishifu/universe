import { Injectable } from '@nestjs/common';

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runProcess } from '@libs/nest-core';
import { S3ObjectNotFoundError, S3Service } from '@libs/nest-s3';
import {
  costUsd,
  PROXY,
  runOptionsSchema,
  type TokenUsage,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import { GeminiError, GeminiService } from '../analysis/gemini.service';
import { PRESETS, proxyVideoKbps } from '../pipeline/pipeline-requests';

import {
  DESCRIBE_ANSWER_SCHEMA,
  DESCRIBE_INSTRUCTION,
  describeContext,
  parseDescription,
} from './describe-prompt';

/** Cuts are short and already small; this only catches a stuck ffmpeg. */
const FFMPEG_TIMEOUT_MS = 2 * 60_000;
/** For a cut whose length couldn't be probed: the longest the analysis makes, with room. */
const UNKNOWN_DURATION_SEC = 120;

/** What cuts are described with: the analysis's defaults. Change DESCRIPTION_VERSION with it. */
const OPTIONS = runOptionsSchema.parse({});

export class DescribeError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

/** Has Gemini describe a cut, from a small copy of it. */
@Injectable()
export class DescriberService {
  constructor(
    private readonly s3: S3Service,
    private readonly gemini: GeminiService,
    private readonly environmentService: EnvironmentService,
  ) {}

  async describe({
    video,
    durationSec,
    game,
    title,
    signal,
    onCost,
  }: {
    video: { bucket: string; key: string };
    durationSec: number | null;
    game: string | null;
    title: string;
    signal: AbortSignal;
    /** Called with what each call cost, before its answer is looked at. */
    onCost: (costUsd: number) => Promise<void>;
  }): Promise<{ text: string; model: string }> {
    const charge = (usage: TokenUsage) =>
      onCost(costUsd(OPTIONS.model, usage, new Date()));
    const data = await this.smallCopy(video, durationSec, signal);
    let answer;
    try {
      answer = await this.gemini.generate({
        options: OPTIONS,
        media: { data, mimeType: PROXY.contentType },
        systemInstruction: DESCRIBE_INSTRUCTION,
        answerSchema: DESCRIBE_ANSWER_SCHEMA,
        context: describeContext({ game, title }),
        signal,
      });
    } catch (error) {
      if (!(error instanceof GeminiError)) throw error;
      if (error.usage) await charge(error.usage);
      throw new DescribeError(error.message, error.retryable);
    }
    await charge(answer.usage);
    const text = parseDescription(answer.text);
    if (text === null) {
      throw new DescribeError("Gemini's answer had no description", true);
    }
    return { text, model: OPTIONS.model };
  }

  /** The cut at the size the analysis's proxies are, so it can be sent inline. */
  private async smallCopy(
    { bucket, key }: { bucket: string; key: string },
    durationSec: number | null,
    signal: AbortSignal,
  ): Promise<Buffer> {
    const { proxy: preset } = PRESETS;
    let videoKbps: number;
    try {
      videoKbps = proxyVideoKbps(durationSec ?? UNKNOWN_DURATION_SEC);
    } catch (error) {
      // Too long to send, however often it's tried.
      throw new DescribeError(
        error instanceof Error ? error.message : String(error),
        false,
      );
    }
    const dir = await mkdtemp(join(tmpdir(), 'clipper-describe-'));
    try {
      const input = join(dir, 'cut.mp4');
      const output = join(dir, 'small.mp4');
      try {
        await this.s3.downloadToFile(bucket, key, input);
      } catch (error) {
        if (!(error instanceof S3ObjectNotFoundError)) throw error;
        throw new DescribeError(error.message, false);
      }
      const scale = `scale=w='min(iw,${preset.maxWidth})':h='min(ih,${preset.maxHeight})':force_original_aspect_ratio=decrease:force_divisible_by=2`;
      // prettier-ignore
      await runProcess(
        this.environmentService.environment.ffmpegPath,
        [
          '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', input,
          // `?`: a recording can have no audio.
          '-map', '0:v:0', '-map', '0:a:0?',
          '-vf', `fps=${preset.fps},${scale},format=yuv420p`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', `${videoKbps}k`,
          '-maxrate', `${videoKbps}k`, '-bufsize', `${videoKbps * 2}k`,
          '-c:a', 'aac', '-ac', '1', '-b:a', `${preset.audioKbps}k`,
          '-movflags', '+faststart', output,
        ],
        { timeoutMs: FFMPEG_TIMEOUT_MS, signal },
      );
      const data = await readFile(output);
      if (data.length > PROXY.maxBytes) {
        throw new DescribeError(
          `The cut is ${data.length} bytes even when small, over the ${PROXY.maxBytes} inline limit`,
          false,
        );
      }
      return data;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
