import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { DeadLetterService } from '@libs/nest-dead-letter';
import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  TranscriptionClient,
  TranscriptionFailedError,
} from '@platform/transcription-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { IndexStore } from '../../store/index.store';

import { IndexingService } from './indexing.service';

/**
 * Saves a cut's transcript and queues its embedding. Its transcription child is set to let it run
 * either way, so a failed transcription is saved on the cut's row rather than lost.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'storeTranscript', { concurrency: 4 })
export class StoreTranscriptProcessor extends WorkerHost {
  private readonly logger = new Logger(StoreTranscriptProcessor.name);

  constructor(
    private readonly transcription: TranscriptionClient,
    private readonly store: IndexStore,
    private readonly indexing: IndexingService,
    private readonly trackingService: TrackingService,
    private readonly deadLetters: DeadLetterService,
  ) {
    super();
  }

  /** Postgres or Redis failing every attempt: kept as a dead letter, with a notification. */
  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): Promise<void> {
    return this.deadLetters.onFailed(job, error);
  }

  override async process(job: ClipperQueueJob<'storeTranscript'>) {
    const { cutId, attempt } = job.data;
    let result: Awaited<ReturnType<TranscriptionClient['getResult']>>;
    try {
      result = await this.transcription.getResult(job);
    } catch (error) {
      if (!(error instanceof TranscriptionFailedError)) throw error;
      const { latest, embedding } = await this.store.failTranscript(
        cutId,
        attempt,
        error.message,
      );
      if (!latest) return;
      this.logger.warn(`Cut ${cutId}: transcription failed: ${error.message}`);
      this.trackingService.trackEvent({
        name: 'clipper_index-failed',
        properties: { cutId, step: 'transcribe' },
        extra: { error: error.message },
      });
      // It keeps its earlier transcript, embedded with its title as it is now.
      if (embedding) await this.indexing.embed(embedding);
      return;
    }

    const { transcript, analytics } = result;
    const span = ({
      startMs,
      endMs,
      text,
    }: (typeof transcript.segments)[number]) => ({
      startMs,
      endMs,
      text,
    });
    const claim = await this.store.saveTranscript(cutId, attempt, {
      model: transcript.model,
      language: transcript.language,
      text: transcript.text.trim(),
      segments: transcript.segments.map(span),
      words: transcript.words?.map(span) ?? null,
    });
    if (!claim) {
      this.logger.debug(
        `Cut ${cutId}: transcribed again since attempt ${attempt}, so it's dropped`,
      );
      return;
    }
    await this.indexing.embed(claim);
    this.trackingService.trackEvent({
      name: 'clipper_cut-transcribed',
      properties: {
        cutId,
        model: transcript.model,
        language: transcript.language,
      },
      extra: {
        audioDurationMs: analytics.audioDurationMs,
        realtimeFactor: analytics.realtimeFactor,
        waitTimeMs: analytics.waitTimeMs,
        characters: transcript.text.trim().length,
      },
    });
  }
}
