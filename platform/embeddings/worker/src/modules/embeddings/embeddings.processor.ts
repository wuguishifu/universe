import { WorkerHost } from '@nestjs/bullmq';
import {
  BeforeApplicationShutdown,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import z from 'zod';

import { UniverseProcessor } from '@libs/queue';
import {
  EMBEDDINGS_QUEUE_CONFIG,
  embeddingRequestSchema,
  type EmbeddingsJob,
  type EmbeddingsJobResult,
} from '@platform/embeddings-contracts';

import { EmbedderService } from './embedder.service';

// One job at a time (BullMQ's default concurrency): the embedder runs one request at a time anyway,
// and a query only ever waits behind the job in progress. Started by hand once the model is loaded.
@UniverseProcessor(EMBEDDINGS_QUEUE_CONFIG, 'embed', { autorun: false })
export class EmbeddingsProcessor
  extends WorkerHost
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(EmbeddingsProcessor.name);

  constructor(private readonly embedder: EmbedderService) {
    super();
  }

  // EmbedderService loads the model in onModuleInit, which every module has finished by now.
  onApplicationBootstrap() {
    this.worker.run().catch((error: unknown) => {
      this.logger.error(`The worker stopped: ${String(error)}`);
    });
  }

  // Lets the job in progress finish. EmbedderService stops the embedder at the same time, which
  // waits for that job's request but fails it if it's still waiting for the embedder to restart.
  async beforeApplicationShutdown() {
    await this.worker.close();
  }

  override async process(
    job: EmbeddingsJob<'embed'>,
  ): Promise<EmbeddingsJobResult<'embed'>> {
    const parsed = embeddingRequestSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(
        `Invalid request:\n${z.prettifyError(parsed.error)}`,
      );
    }
    const { inputs, instruction, dimensions } = parsed.data;
    if (dimensions !== undefined && dimensions > this.embedder.dimensions) {
      throw new UnrecoverableError(
        `dimensions must be at most ${this.embedder.dimensions} for ${this.embedder.model}`,
      );
    }

    const startTime = Date.now();
    // Errors here are the embedder's (it crashed, or failed a valid request), so they're retried.
    const embeddings = await this.embedder.embed({
      inputs,
      instruction,
      dimensions,
    });

    return {
      model: this.embedder.model,
      dimensions: dimensions ?? this.embedder.dimensions,
      embeddings,
      analytics: {
        waitTimeMs: (job.processedOn ?? Date.now()) - job.timestamp,
        embedProcessingTimeMs: Date.now() - startTime,
        totalTokens: embeddings.reduce((sum, { tokens }) => sum + tokens, 0),
      },
    };
  }
}
