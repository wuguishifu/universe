import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { DeadLetterService } from '@libs/nest-dead-letter';
import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  type DecodedEmbeddingResult,
  EmbeddingFailedError,
  EmbeddingsClient,
  isEmbeddingFailure,
} from '@platform/embeddings-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';
import { CLIPPER_EMBEDDING_DIMENSIONS } from '@projects/clipper-db-schema';

import { EnvironmentService } from '../../config/environment';
import { IndexStore } from '../../store/index.store';

/**
 * Saves a cut's vector. Its embedding child is set to let it run either way, so a failed embedding
 * is saved on the cut's row rather than lost.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'storeEmbedding', { concurrency: 4 })
export class StoreEmbeddingProcessor extends WorkerHost {
  private readonly logger = new Logger(StoreEmbeddingProcessor.name);

  constructor(
    private readonly embeddings: EmbeddingsClient,
    private readonly store: IndexStore,
    private readonly trackingService: TrackingService,
    private readonly deadLetters: DeadLetterService,
    private readonly environmentService: EnvironmentService,
  ) {
    super();
  }

  /** Postgres failing every attempt: kept as a dead letter, with a notification. */
  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): Promise<void> {
    return this.deadLetters.onFailed(job, error);
  }

  override async process(job: ClipperQueueJob<'storeEmbedding'>) {
    const { cutId, attempt, inputHash } = job.data;
    let result: DecodedEmbeddingResult;
    try {
      result = await this.embeddings.getResult(job);
    } catch (error) {
      if (!(error instanceof EmbeddingFailedError)) throw error;
      return await this.fail(cutId, attempt, error.message);
    }
    const [embedding] = result.embeddings;
    if (!embedding) {
      return await this.fail(cutId, attempt, 'The embedding came back empty');
    }
    if (isEmbeddingFailure(embedding)) {
      return await this.fail(cutId, attempt, embedding.error.message);
    }
    // cut_embeddings holds one size of vector; another model's won't fit, and retrying won't help.
    if (embedding.vector.length !== CLIPPER_EMBEDDING_DIMENSIONS) {
      return await this.fail(
        cutId,
        attempt,
        `${result.model} returned ${embedding.vector.length} dimensions; cut_embeddings holds ${CLIPPER_EMBEDDING_DIMENSIONS}`,
      );
    }

    const expected = this.environmentService.environment.clipperEmbeddingModel;
    if (result.model !== expected) {
      // Saved anyway, under its own model; searches use CLIPPER_EMBEDDING_MODEL's.
      this.logger.warn(
        `Cut ${cutId} was embedded with ${result.model}, but CLIPPER_EMBEDDING_MODEL is ${expected}`,
      );
    }
    const saved = await this.store.saveEmbedding(cutId, attempt, inputHash, {
      model: result.model,
      vector: embedding.vector,
      tokens: embedding.tokens,
      truncated: embedding.truncated,
    });
    if (!saved) {
      this.logger.debug(
        `Cut ${cutId}: embedded again since attempt ${attempt}, so it's dropped`,
      );
      return;
    }
    this.trackingService.trackEvent({
      name: 'clipper_cut-embedded',
      properties: { cutId, model: result.model },
      extra: { tokens: embedding.tokens, truncated: embedding.truncated },
    });
  }

  private async fail(cutId: string, attempt: number, error: string) {
    const latest = await this.store.failEmbedding(cutId, attempt, error);
    if (!latest) return;
    this.logger.warn(`Cut ${cutId}: embedding failed: ${error}`);
    this.trackingService.trackEvent({
      name: 'clipper_index-failed',
      properties: { cutId, step: 'embed' },
      extra: { error },
    });
  }
}
