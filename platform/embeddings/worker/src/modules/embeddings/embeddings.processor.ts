import { WorkerHost } from '@nestjs/bullmq';
import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import z from 'zod';

import path from 'node:path';

import { UniverseProcessor } from '@libs/queue';
import {
  EMBEDDINGS_QUEUE_CONFIG,
  embeddingRequestSchema,
  type EmbeddingFailure,
  type EmbeddingResult,
  type EmbeddingsJob,
  type EmbeddingsJobResult,
  isEmbeddingFailure,
} from '@platform/embeddings-contracts';

import { EnvironmentService } from '../../config/environment';

import { type EmbedderInput } from './embedder-process';
import { EmbedderService } from './embedder.service';
import { ImageFilesService } from './image-files.service';

/**
 * Embeds a job's inputs. Registered once per deployment, for its role's queue (see the two
 * subclasses below).
 *
 * One job at a time (BullMQ's default concurrency): the embedder runs one request at a time anyway,
 * and a query only ever waits behind the job in progress. Started by hand once the model is loaded.
 */
@Injectable()
export abstract class EmbeddingsProcessor
  extends WorkerHost
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(EmbeddingsProcessor.name);

  constructor(
    private readonly embedder: EmbedderService,
    private readonly images: ImageFilesService,
    private readonly environmentService: EnvironmentService,
  ) {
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
    job: EmbeddingsJob<'text'>,
  ): Promise<EmbeddingsJobResult<'text'>> {
    const parsed = embeddingRequestSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(
        `Invalid request:\n${z.prettifyError(parsed.error)}`,
      );
    }
    const { inputs, instruction, dimensions } = parsed.data;
    const { embeddingsRole } = this.environmentService.environment;
    if (embeddingsRole === 'text' && inputs.some((i) => i.type === 'image')) {
      throw new UnrecoverableError(
        "This worker's model embeds text only; send images to the image role",
      );
    }
    if (dimensions !== undefined && dimensions > this.embedder.dimensions) {
      throw new UnrecoverableError(
        `dimensions must be at most ${this.embedder.dimensions} for ${this.embedder.model}`,
      );
    }

    const startTime = Date.now();
    const hasImages = inputs.some((input) => input.type === 'image');
    const dir = hasImages ? await this.images.createJobDir() : undefined;
    try {
      // An image that's missing or too big fails on its own; it isn't sent to the embedder.
      const failures = new Map<number, EmbeddingFailure>();
      const prepared = await Promise.all(
        inputs.map(async (input, i): Promise<EmbedderInput | undefined> => {
          if (input.type === 'text') return input;
          const dest = path.join(dir ?? '', `${i}`);
          const failure = await this.images.download(input.content, dest);
          if (failure) {
            failures.set(i, failure);
            return undefined;
          }
          return { type: 'image', path: dest };
        }),
      );
      const toEmbed = prepared.filter((input) => input !== undefined);

      // Errors here are the embedder's (it crashed, or failed a valid request), so they're retried.
      const embedded = toEmbed.length
        ? await this.embedder.embed({
            inputs: toEmbed,
            instruction,
            dimensions,
          })
        : [];

      let next = 0;
      const embeddings: EmbeddingResult['embeddings'] = inputs.map(
        (input, i) => {
          const result = failures.get(i) ?? embedded[next++] ?? missing(i);
          const local = prepared[i];
          // The embedder names the file it was given, which means nothing to the caller.
          if (
            isEmbeddingFailure(result) &&
            input.type === 'image' &&
            local?.type === 'image'
          ) {
            const { bucket, key } = input.content;
            return {
              error: {
                ...result.error,
                message: result.error.message
                  .split(local.path)
                  .join(`s3://${bucket}/${key}`),
              },
            };
          }
          return result;
        },
      );

      return {
        model: this.embedder.model,
        dimensions: dimensions ?? this.embedder.dimensions,
        embeddings,
        analytics: {
          waitTimeMs: (job.processedOn ?? Date.now()) - job.timestamp,
          embedProcessingTimeMs: Date.now() - startTime,
          totalTokens: embeddings.reduce(
            (sum, e) => sum + ('tokens' in e ? e.tokens : 0),
            0,
          ),
        },
      };
    } finally {
      if (dir) await this.images.remove(dir);
    }
  }
}

function missing(index: number): never {
  throw new Error(`The embedder returned no embedding for input ${index}`);
}

@UniverseProcessor(EMBEDDINGS_QUEUE_CONFIG, 'text', { autorun: false })
export class TextEmbeddingsProcessor extends EmbeddingsProcessor {}

@UniverseProcessor(EMBEDDINGS_QUEUE_CONFIG, 'image', { autorun: false })
export class ImageEmbeddingsProcessor extends EmbeddingsProcessor {}
