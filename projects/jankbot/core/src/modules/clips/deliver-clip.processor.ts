import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { channelMention } from 'discord.js';

import { buffer } from 'stream/consumers';

import { S3Service } from '@libs/nest-s3';
import { FlowChildFailedError, UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  CLIP_BUILDER,
  INTERACTION_TOKEN_TTL_MS,
  JANKBOT_QUEUE_CONFIG,
  type JankbotQueueJob,
} from '@projects/jankbot-contracts';

import { EnvironmentService } from '../../config/environment';
import { DiscordRestService } from '../discord/discord-rest.service';

const isTokenExpired = (receivedAt: number) =>
  Date.now() - receivedAt > INTERACTION_TOKEN_TTL_MS;

/** Replies to a `/clip` with its file, once the stitcher has made it. */
@UniverseProcessor(JANKBOT_QUEUE_CONFIG, 'deliverClips', { concurrency: 4 })
export class DeliverClipProcessor extends WorkerHost {
  private readonly logger = new Logger(DeliverClipProcessor.name);

  constructor(
    private readonly discord: DiscordRestService,
    private readonly s3: S3Service,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: JankbotQueueJob<'deliverClips'> | undefined,
    error: Error,
  ) {
    if (!job) {
      this.logger.error(`Job failed: ${error.message}`);
      return;
    }
    const { guildId, interactionId, receivedAt } = job.data;
    const attempts = job.opts.attempts ?? 1;
    const final =
      error instanceof UnrecoverableError || job.attemptsMade >= attempts;
    this.logger[final ? 'error' : 'warn'](
      `[${guildId}] Clip ${interactionId}: attempt ${job.attemptsMade}/${attempts} failed: ${error.message}${final ? ' (giving up)' : ' (will retry)'}`,
    );
    if (!final || isTokenExpired(receivedAt)) return;
    // Otherwise the deferred reply would say "thinking..." until Discord times it out.
    try {
      await this.discord.editReply(job.data, {
        content: "Couldn't post that clip. Try again?",
      });
    } catch (editError) {
      this.logger.warn(
        `Couldn't report the failure of clip ${interactionId}`,
        editError,
      );
    }
  }

  async process(job: JankbotQueueJob<'deliverClips'>): Promise<void> {
    const { guildId, channelId, startsAt, endsAt, receivedAt } = job.data;

    let clip: Awaited<ReturnType<typeof CLIP_BUILDER.getResult>>;
    try {
      clip = await CLIP_BUILDER.getResult(job);
    } catch (error) {
      if (!(error instanceof FlowChildFailedError)) throw error;
      // The stitcher gave up; retrying here would just read the same failure.
      throw new UnrecoverableError(error.message);
    }
    // The stitcher was down for a while. The clip is still in S3.
    if (isTokenExpired(receivedAt)) {
      throw new UnrecoverableError(
        `Interaction token expired before ${clip.s3Key} could be posted`,
      );
    }

    // At most a couple of MB (CLIP_SECONDS.max), well within Discord's upload limit.
    const { body } = await this.s3.getObjectStream({
      bucket: this.environmentService.environment.recordingsS3Bucket,
      key: clip.s3Key,
    });
    const data = await buffer(body);
    await this.discord.editReply(
      job.data,
      {
        content: `🎬 The last ${Math.round((endsAt - startsAt) / 1000)} seconds in ${channelMention(channelId)}`,
      },
      [{ name: 'clip.ogg', data, contentType: 'audio/ogg' }],
    );

    this.trackingService.trackEvent({
      name: 'clip-delivered',
      properties: { guildId },
      extra: {
        requestedMs: endsAt - startsAt,
        durationMs: clip.durationMs,
        bytes: data.length,
        // From running the command to the clip being in chat.
        sinceRequestedMs: Date.now() - receivedAt,
      },
    });
  }
}
