import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { UniverseProcessor } from '@libs/queue';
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

import { DescriptionsStore } from '../../store/descriptions.store';

/**
 * Saves a cut's vector. Its embedding child is set to let it run either way, so a failed embedding
 * is saved on the cut's row rather than lost.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'storeCutEmbedding', {
  concurrency: 4,
})
export class StoreCutEmbeddingProcessor extends WorkerHost {
  private readonly logger = new Logger(StoreCutEmbeddingProcessor.name);

  constructor(
    private readonly embeddings: EmbeddingsClient,
    private readonly store: DescriptionsStore,
  ) {
    super();
  }

  override async process(
    job: ClipperQueueJob<'storeCutEmbedding'>,
  ): Promise<void> {
    const { cutId, attempt, inputHash } = job.data;
    const result = await this.result(job);
    if ('error' in result) {
      this.logger.warn(`Cut ${cutId}: embedding failed: ${result.error}`);
      await this.store.failEmbedding(cutId, attempt, result.error);
      return;
    }
    await this.store.saveEmbedding(cutId, attempt, { ...result, inputHash });
  }

  private async result(
    job: ClipperQueueJob<'storeCutEmbedding'>,
  ): Promise<{ model: string; vector: number[] } | { error: string }> {
    let result: DecodedEmbeddingResult;
    try {
      result = await this.embeddings.getResult(job);
    } catch (error) {
      if (!(error instanceof EmbeddingFailedError)) throw error;
      return { error: error.message };
    }
    const [embedding] = result.embeddings;
    if (!embedding) return { error: 'The embedding came back empty' };
    if (isEmbeddingFailure(embedding)) {
      return { error: embedding.error.message };
    }
    // The column holds one size of vector; another model's won't fit, however often it's tried.
    if (embedding.vector.length !== CLIPPER_EMBEDDING_DIMENSIONS) {
      return {
        error: `${result.model} returned ${embedding.vector.length} dimensions; cut_embeddings holds ${CLIPPER_EMBEDDING_DIMENSIONS}`,
      };
    }
    return { model: result.model, vector: embedding.vector };
  }
}
