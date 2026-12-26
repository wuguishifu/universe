import { Inject, Injectable, Logger } from '@nestjs/common';

import { FlowClient, pipeEnd } from '@libs/queue';
import { EmbeddingsClient, textInput } from '@platform/embeddings-client-nest';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_PRIORITY,
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueue,
} from '@projects/clipper-contracts';

import {
  DescriptionsStore,
  type EmbeddingClaim,
} from '../../store/descriptions.store';
import { messageOf } from '../common/message-of';

/**
 * Makes cuts searchable by what happens in them: a `describeCut` job has Gemini describe the cut,
 * then a pipe embeds the description (embeddings-worker) and saves the vector (`storeCutEmbedding`).
 */
@Injectable()
export class DescriptionsService {
  private readonly logger = new Logger(DescriptionsService.name);

  constructor(
    private readonly store: DescriptionsStore,
    @Inject(CLIPPER_QUEUE_CONFIG.describeCut.queueName)
    private readonly queue: ClipperQueue<'describeCut'>,
    private readonly flows: FlowClient,
    private readonly embeddings: EmbeddingsClient,
  ) {}

  /**
   * Describes a clip job's new cuts, ahead of any backfill. They're already viewable and
   * shareable, so this never throws: `describe-cuts` picks up any it couldn't queue.
   */
  async describeNew(clipJobId: string): Promise<void> {
    try {
      await this.describe(await this.store.cutsOf(clipJobId), {
        priority: CLIPPER_PRIORITY.auto,
      });
    } catch (error) {
      this.logger.error(
        `Clip job ${clipJobId}: couldn't queue its cuts' descriptions: ${messageOf(error)}`,
      );
    }
  }

  /**
   * Queues the cuts that need describing, and returns how many. If their jobs can't be queued,
   * they're marked failed rather than left waiting, so the next run picks them up.
   */
  async describe(
    cutIds: string[],
    {
      requeue,
      priority = CLIPPER_PRIORITY.manual,
    }: { requeue?: boolean; priority?: number } = {},
  ): Promise<number> {
    const claims = await this.store.claim(cutIds, { requeue });
    if (claims.length === 0) return 0;
    try {
      await this.queue.addBulk(
        claims.map(({ cutId, attempt }) => ({
          name: CLIPPER_QUEUE_CONFIG.describeCut.jobName,
          data: { cutId, attempt },
          opts: {
            ...CLIPPER_JOB_OPTIONS.describeCut,
            jobId: `${cutId}-describe-${attempt}`,
            priority,
          },
        })),
      );
    } catch (error) {
      await this.release(error, (reason) =>
        Promise.all(
          claims.map(({ cutId, attempt }) =>
            this.store.fail(cutId, attempt, reason),
          ),
        ),
      );
      throw error;
    }
    return claims.length;
  }

  /** Embeds a described cut with its text as it is now, e.g. after a rename. */
  async reembed(cutId: string): Promise<boolean> {
    const claim = await this.store.claimEmbedding(cutId);
    if (!claim) return false;
    await this.embed(claim);
    return true;
  }

  /** For a describe job run again after saving: queues the embedding, if it's still needed. */
  async resumeEmbedding(cutId: string): Promise<void> {
    const claim = await this.store.resumeEmbedding(cutId);
    if (claim) await this.embed(claim);
  }

  /** Queues an embedding. If it can't be, it's marked failed, so the next run picks it up. */
  async embed({ cutId, attempt, document, inputHash }: EmbeddingClaim) {
    try {
      await this.flows.addPipe({
        idempotencyKey: `${cutId}-embed-${attempt}`,
        steps: [
          this.embeddings.step(
            { inputs: [textInput(document)] },
            { onFailure: 'run-parent' },
          ),
          pipeEnd(
            CLIPPER_QUEUE_CONFIG,
            'storeCutEmbedding',
            { cutId, attempt, inputHash },
            CLIPPER_JOB_OPTIONS.storeCutEmbedding,
          ),
        ],
      });
    } catch (error) {
      await this.release(error, (reason) =>
        this.store.failEmbedding(cutId, attempt, reason),
      );
      throw error;
    }
  }

  /** Marks what couldn't be queued as failed; the queueing error is the one to throw either way. */
  private async release(
    error: unknown,
    fail: (reason: string) => Promise<unknown>,
  ): Promise<void> {
    try {
      await fail(`Couldn't be queued: ${messageOf(error)}`);
    } catch (failError) {
      this.logger.error(
        `Couldn't mark it failed, so it needs --requeue: ${messageOf(failError)}`,
      );
    }
  }
}
