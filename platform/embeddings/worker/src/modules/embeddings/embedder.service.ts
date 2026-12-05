import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';

import { EnvironmentService } from '../../config/environment';

import {
  EmbedderProcess,
  type EmbedderEmbedding,
  type EmbedderFailure,
  type EmbedderRequest,
} from './embedder-process';

/** The embedder child process, started with the app and stopped with it. */
@Injectable()
export class EmbedderService
  implements OnModuleInit, BeforeApplicationShutdown
{
  private readonly logger = new Logger('Embedder');
  private readonly process: EmbedderProcess;
  private modelDimensions?: number;

  constructor(private readonly environmentService: EnvironmentService) {
    const {
      embedderPath,
      embeddingModelDir,
      embeddingMaxTokens,
      embeddingBatchTokens,
      embeddingImageMaxPixels,
      embedderMemoryLimitMb,
    } = this.environmentService.environment;
    // prettier-ignore
    this.process = new EmbedderProcess({
      command: embedderPath,
      args: [
        '--model-dir', embeddingModelDir,
        '--max-tokens', String(embeddingMaxTokens),
        '--batch-tokens', String(embeddingBatchTokens),
        '--image-max-pixels', String(embeddingImageMaxPixels),
        ...(embedderMemoryLimitMb === undefined
          ? []
          : ['--memory-limit-mb', String(embedderMemoryLimitMb)]),
      ],
      logger: this.logger,
    });
  }

  /**
   * Loads the model before the app finishes starting, so a broken install, or a model that doesn't
   * fit the role, fails the boot rather than every job.
   */
  async onModuleInit() {
    const { dimensions, inputTypes } = await this.process.start();
    const { embeddingsRole } = this.environmentService.environment;
    const embedsImages = inputTypes.includes('image');
    // A text deployment running an image model would answer text queries in the image space,
    // which no text index could compare against: refuse that as much as the reverse.
    if ((embeddingsRole === 'image') !== embedsImages) {
      await this.process.stop();
      throw new Error(
        `EMBEDDINGS_ROLE is ${embeddingsRole}, but the model in EMBEDDING_MODEL_DIR embeds ${inputTypes.join(' and ')}`,
      );
    }
    this.modelDimensions = dimensions;
    this.logger.log(
      `Loaded ${this.model} (${dimensions} dimensions) for the ${embeddingsRole} role`,
    );
  }

  // In the same phase as EmbeddingsProcessor closing its worker, which waits for the job in
  // progress: stopping lets that job's request finish, but fails it if it's waiting on a restart
  // that might never succeed, so shutdown can't hang.
  async beforeApplicationShutdown() {
    await this.process.stop();
  }

  /**
   * What results report as `model`. An image model's vectors also depend on the size images are
   * scaled to, so that's part of it: changing either means re-embedding.
   */
  get model(): string {
    const { embeddingsRole, embeddingModel, embeddingImageMaxPixels } =
      this.environmentService.environment;
    return embeddingsRole === 'image'
      ? `${embeddingModel}#px${embeddingImageMaxPixels}`
      : embeddingModel;
  }

  /** The model's full vector size. */
  get dimensions(): number {
    if (this.modelDimensions === undefined) {
      throw new Error("The embedder hasn't started yet");
    }
    return this.modelDimensions;
  }

  public embed(
    request: EmbedderRequest,
  ): Promise<(EmbedderEmbedding | EmbedderFailure)[]> {
    return this.process.embed(request);
  }
}
