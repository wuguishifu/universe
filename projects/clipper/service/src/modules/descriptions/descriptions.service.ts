import { Inject, Injectable } from '@nestjs/common';

import { FlowClient, pipeEnd } from '@libs/queue';
import { EmbeddingsClient, textInput } from '@platform/embeddings-client-nest';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueue,
} from '@projects/clipper-contracts';

import {
  DescriptionsStore,
  type EmbeddingClaim,
} from '../../store/descriptions.store';

/**
 * Makes cuts searchable by what happens in them: a `describeCut` job has Gemini describe the cut,
 * then a pipe embeds the description (embeddings-worker) and saves the vector (`storeCutEmbedding`).
 */
@Injectable()
export class DescriptionsService {
  constructor(
    private readonly store: DescriptionsStore,
    @Inject(CLIPPER_QUEUE_CONFIG.describeCut.queueName)
    private readonly queue: ClipperQueue<'describeCut'>,
    private readonly flows: FlowClient,
    private readonly embeddings: EmbeddingsClient,
  ) {}

  /** Queues the cuts that need describing, and returns how many. */
  async describe(
    cutIds: string[],
    options: { requeue?: boolean } = {},
  ): Promise<number> {
    const claims = await this.store.claim(cutIds, options);
    await this.queue.addBulk(
      claims.map(({ cutId, attempt }) => ({
        name: CLIPPER_QUEUE_CONFIG.describeCut.jobName,
        data: { cutId, attempt },
        opts: {
          ...CLIPPER_JOB_OPTIONS.describeCut,
          jobId: `${cutId}-describe-${attempt}`,
        },
      })),
    );
    return claims.length;
  }

  /** Embeds a described cut with its text as it is now, e.g. after a rename. */
  async reembed(cutId: string): Promise<boolean> {
    const claim = await this.store.claimEmbedding(cutId);
    if (!claim) return false;
    await this.embed(claim);
    return true;
  }

  async embed({ cutId, attempt, document, inputHash }: EmbeddingClaim) {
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
  }
}
