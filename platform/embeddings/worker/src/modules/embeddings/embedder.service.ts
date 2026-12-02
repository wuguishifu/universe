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
    } = this.environmentService.environment;
    // prettier-ignore
    this.process = new EmbedderProcess({
      command: embedderPath,
      args: [
        '--model-dir', embeddingModelDir,
        '--max-tokens', String(embeddingMaxTokens),
        '--batch-tokens', String(embeddingBatchTokens),
      ],
      logger: this.logger,
    });
  }

  /** Loads the model before the app finishes starting, so a broken install fails the boot. */
  async onModuleInit() {
    const { dimensions } = await this.process.start();
    this.modelDimensions = dimensions;
    this.logger.log(`Loaded ${this.model} (${dimensions} dimensions)`);
  }

  // In the same phase as EmbeddingsProcessor closing its worker, which waits for the job in
  // progress: stopping lets that job's request finish, but fails it if it's waiting on a restart
  // that might never succeed, so shutdown can't hang.
  async beforeApplicationShutdown() {
    await this.process.stop();
  }

  get model(): string {
    return this.environmentService.environment.embeddingModel;
  }

  /** The model's full vector size. */
  get dimensions(): number {
    if (this.modelDimensions === undefined) {
      throw new Error("The embedder hasn't started yet");
    }
    return this.modelDimensions;
  }

  public embed(request: EmbedderRequest): Promise<EmbedderEmbedding[]> {
    return this.process.embed(request);
  }
}
