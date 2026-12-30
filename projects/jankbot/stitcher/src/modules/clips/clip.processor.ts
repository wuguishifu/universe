import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import OpusScript from 'opusscript';

import { createReadStream } from 'fs';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { setImmediate } from 'timers/promises';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  createClipS3Key,
  JANKBOT_QUEUE_CONFIG,
  type JankbotJobData,
  type JankbotQueueJob,
} from '@projects/jankbot-contracts';

import { EnvironmentService } from '../../config/environment';
import { EncoderService } from '../encoding/encoder.service';

import {
  CLIP_CHANNELS,
  CLIP_SAMPLE_RATE,
  clipDurationMs,
  ClipMix,
} from './mix';

/** Mixes the audio the gateway sent for a `/clip` into one Ogg Opus file, in S3. */
// One at a time: a two-minute clip is ~50MB while it's being mixed, and takes seconds. Its own
// worker, so it never waits for a session's compilations.
@UniverseProcessor(JANKBOT_QUEUE_CONFIG, 'clips', { concurrency: 1 })
export class ClipProcessor extends WorkerHost {
  private readonly logger = new Logger(ClipProcessor.name);

  constructor(
    private readonly s3: S3Service,
    private readonly encoder: EncoderService,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  @OnWorkerEvent('failed')
  onFailed(job: JankbotQueueJob<'clips'> | undefined, error: Error) {
    // core reports it to whoever ran the command.
    this.logger.error(
      job
        ? `[${job.data.guildId}] Clip ${job.data.interactionId}: attempt ${job.attemptsMade} failed: ${error.message}`
        : `Job failed: ${error.message}`,
    );
  }

  async process(job: JankbotQueueJob<'clips'>) {
    const { interactionId, guildId, endsAt, speakers } = job.data;
    const { recordingsS3Bucket } = this.environmentService.environment;
    const startedAt = Date.now();

    const { samples, undecodable } = await mixSpeakers(job.data);
    // The gateway doesn't send clips nobody spoke in, and decoding again wouldn't go any better.
    if (samples.length === 0) {
      throw new UnrecoverableError('None of the audio was decodable');
    }

    const s3Key = createClipS3Key(interactionId, endsAt);
    const durationMs = clipDurationMs(samples);
    const workDir = await mkdtemp(path.join(tmpdir(), 'jankbot-clip-'));
    try {
      const pcmPath = path.join(workDir, 'clip.pcm');
      await writeFile(pcmPath, samples);
      const oggPath = await this.encoder.encodeOggOpus(pcmPath, {
        sampleFormat: 'f32le',
        sampleRate: CLIP_SAMPLE_RATE,
        channels: CLIP_CHANNELS,
        bitrate: '96k',
        // People talking over each other add up to more than full scale, which would distort.
        filter: 'alimiter=limit=0.95:level=false',
      });
      await this.s3.putObject({
        bucket: recordingsS3Bucket,
        key: s3Key,
        data: createReadStream(oggPath),
        contentType: 'audio/ogg',
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }

    this.logger.log(
      `[${guildId}] Clipped ${(durationMs / 1000).toFixed(1)}s → s3://${recordingsS3Bucket}/${s3Key}`,
    );
    this.trackingService.trackEvent({
      name: 'clip-built',
      properties: { guildId },
      extra: {
        speakers: speakers.length,
        durationMs,
        undecodablePackets: undecodable,
        buildMs: Date.now() - startedAt,
        // From running the command to the stitcher picking it up.
        queueWaitMs: startedAt - endsAt,
      },
    });
    return { s3Key, durationMs };
  }
}

async function mixSpeakers({
  startsAt,
  endsAt,
  speakers,
}: JankbotJobData<'clips'>): Promise<{
  samples: Float32Array;
  undecodable: number;
}> {
  const mix = new ClipMix(endsAt - startsAt);
  let undecodable = 0;
  for (const { packets } of speakers) {
    const decoder = new OpusScript(
      CLIP_SAMPLE_RATE,
      CLIP_CHANNELS,
      OpusScript.Application.AUDIO,
    );
    try {
      undecodable += mix.addSpeaker(
        packets.map(([atMs, opus]) => ({
          atMs,
          opus: Buffer.from(opus, 'base64'),
        })),
        (opus) => decoder.decode(opus),
      );
    } finally {
      // It's WASM memory, which isn't garbage collected.
      decoder.delete();
    }
    // Decoding is synchronous; let health checks and other jobs in between speakers.
    await setImmediate();
  }
  return { samples: mix.trimmed(), undecodable };
}
