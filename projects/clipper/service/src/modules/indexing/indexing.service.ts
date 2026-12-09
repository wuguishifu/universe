import { Injectable, Logger } from '@nestjs/common';

import { FlowClient, pipeEnd } from '@libs/queue';
import { EmbeddingsClient, textInput } from '@platform/embeddings-client-nest';
import { TranscriptionClient } from '@platform/transcription-client-nest';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_QUEUE_CONFIG,
} from '@projects/clipper-contracts';

import {
  type EmbeddingClaim,
  IndexStore,
  type TranscriptClaim,
} from '../../store/index.store';

import {
  embedJobId,
  transcriptionPrompt,
  transcriptJobId,
} from './index-document';

export type Queued = { queued: number; failed: number };

/**
 * Indexes cuts for search, after the pipeline: each cut gets two pipes, one after the other.
 *
 *   1. transcription-worker: transcribe   the cut's first audio track (the mix)
 *      storeTranscript (clipper)          saves it, then queues 2
 *   2. embeddings-worker: embed           the cut's game, title, reasoning and transcript
 *      storeEmbedding (clipper)           saves the vector
 *
 * Two pipes rather than one, since the embedded text needs the transcript; and a rename only
 * needs the second. A failed transcription or embedding is saved on the cut's row, and
 * `index-cuts` queues it again.
 */
@Injectable()
export class IndexingService {
  private readonly logger = new Logger(IndexingService.name);

  constructor(
    private readonly store: IndexStore,
    private readonly flows: FlowClient,
    private readonly transcription: TranscriptionClient,
    private readonly embeddings: EmbeddingsClient,
  ) {}

  /** Indexes the cuts a clip job made, once its clip is ready. */
  async indexClipJob(clipJobId: string): Promise<Queued> {
    return await this.indexCuts(await this.store.currentCutIds(clipJobId));
  }

  /**
   * Transcribes (then embeds) the cuts that need it; see `IndexStore.claimTranscripts`. A pipe
   * that couldn't be added leaves its cut transcribing, for `index-cuts --requeue`.
   */
  async indexCuts(
    cutIds: string[],
    options: { requeue?: boolean } = {},
  ): Promise<Queued> {
    const claims = await this.store.claimTranscripts(cutIds, options);
    let failed = 0;
    for (const claim of claims) {
      try {
        await this.transcribe(claim);
      } catch (error) {
        failed += 1;
        this.logger.error(
          `Couldn't queue cut ${claim.cutId}'s transcription: ${messageOf(error)}`,
        );
      }
    }
    return { queued: claims.length - failed, failed };
  }

  /**
   * Embeds a cut again with its text as it is now (after a rename, or when its vector is stale).
   * Does nothing for a cut that isn't transcribed yet: storing its transcript embeds it.
   */
  async reembed(cutId: string): Promise<boolean> {
    const claim = await this.store.claimEmbedding(cutId);
    if (!claim) return false;
    await this.embed(claim);
    return true;
  }

  async embed({ cutId, attempt, document, inputHash }: EmbeddingClaim) {
    // Each attempt's jobs get their own IDs, so a new attempt isn't mistaken for an old one still
    // in Redis.
    await this.flows.addPipe({
      idempotencyKey: embedJobId(cutId, attempt),
      steps: [
        this.embeddings.step(
          { inputs: [textInput(document)] },
          { onFailure: 'run-parent' },
        ),
        pipeEnd(
          CLIPPER_QUEUE_CONFIG,
          'storeEmbedding',
          { cutId, attempt, inputHash },
          CLIPPER_JOB_OPTIONS.storeEmbedding,
        ),
      ],
    });
  }

  private async transcribe({ cutId, attempt, video, game }: TranscriptClaim) {
    const prompt = transcriptionPrompt(game);
    await this.flows.addPipe({
      idempotencyKey: transcriptJobId(cutId, attempt),
      steps: [
        this.transcription.step(
          {
            // The cut has every audio track; whisper hears the first, the recorder's mix.
            source: { type: 's3', ...video },
            options: { wordTimestamps: true, ...(prompt && { prompt }) },
          },
          { onFailure: 'run-parent' },
        ),
        pipeEnd(
          CLIPPER_QUEUE_CONFIG,
          'storeTranscript',
          { cutId, attempt },
          CLIPPER_JOB_OPTIONS.storeTranscript,
        ),
      ],
    });
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
