import { Injectable, Logger } from '@nestjs/common';

import { FlowClient, pipeEnd } from '@libs/queue';
import {
  CLIP_BUILDER,
  JANKBOT_JOB_OPTIONS,
  JANKBOT_QUEUE_CONFIG,
  type VoiceCommandJobData,
  type VoiceCommandResult,
} from '@projects/jankbot-contracts';

import { RecentAudio } from './recent-audio';

type ClipCommand = Extract<VoiceCommandJobData['command'], { action: 'clip' }>;

/**
 * Hands the audio a `/clip` asked for to the stitcher, which mixes it, and then core, which replies
 * with it. The audio is only in this process, but nothing else about a clip needs to be.
 */
@Injectable()
export class ClipService {
  private readonly logger = new Logger(ClipService.name);

  constructor(
    private readonly recentAudio: RecentAudio,
    private readonly flows: FlowClient,
  ) {}

  async clip(
    guildId: string,
    { channelId, startsAt: requestedFrom, endsAt, reply }: ClipCommand,
  ): Promise<VoiceCommandResult> {
    // Commands wait while core is down, and the audio doesn't. What's left is still worth posting,
    // as long as the reply doesn't claim to go back further than it does.
    const startsAt = Math.max(
      requestedFrom,
      this.recentAudio.keptSince(Date.now()),
    );
    if (startsAt >= endsAt) return { status: 'expired' };

    const heard = this.recentAudio.between(guildId, {
      channelId,
      startsAt,
      endsAt,
    });
    if (heard.size === 0) return { status: 'nothing-heard' };

    const { interactionId } = reply;
    await this.flows.addPipe({
      idempotencyKey: interactionId,
      steps: [
        CLIP_BUILDER.step(
          {
            interactionId,
            guildId,
            channelId,
            startsAt,
            endsAt,
            speakers: [...heard].map(([userId, packets]) => ({
              userId,
              packets: packets.map(({ at, opus }): [number, string] => [
                at - startsAt,
                opus.toString('base64'),
              ]),
            })),
          },
          // core still has to say that it failed.
          { onFailure: 'run-parent' },
        ),
        pipeEnd(
          JANKBOT_QUEUE_CONFIG,
          'deliverClips',
          { ...reply, guildId, channelId, startsAt, endsAt },
          JANKBOT_JOB_OPTIONS.deliverClips,
        ),
      ],
    });
    this.logger.log(
      `[${guildId}] Queued a ${(endsAt - startsAt) / 1000}s clip of ${heard.size} speaker(s)`,
    );
    return { status: 'clip-queued' };
  }
}
