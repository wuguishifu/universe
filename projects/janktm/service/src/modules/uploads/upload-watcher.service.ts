import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type Queue } from 'bullmq';

import { api } from '@platform/convex-contracts';

import {
  JANKTM_QUEUE_CONFIG,
  type JanktmJobData,
  type UploadToPromote,
} from '../../queues/queue';
import { ConvexService } from '../common/convex.service';

type PromoteQueue = Queue<JanktmJobData<'promote'>>;

/**
 * How often the latest uploads are queued again. Convex only sends a new result when it changes,
 * so this is what catches a queue write that failed, or a job that ended without Convex hearing
 * (its error didn't get through, or it stalled out) once that job is cleaned up.
 */
const RESYNC_MS = 2 * 60 * 1000;

/**
 * Watches Convex for uploads that are all up and queues a `promote` job for each. Convex can't
 * reach this service (it's Tailscale-only), so it subscribes out instead. Every instance does:
 * the job ID is the upload's, so an upload is only queued once while its job is around.
 */
@Injectable()
export class UploadWatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(UploadWatcher.name);
  private unsubscribe: (() => void) | undefined;
  private resync: ReturnType<typeof setInterval> | undefined;
  private latest: UploadToPromote[] = [];

  constructor(
    private readonly convex: ConvexService,
    @Inject(JANKTM_QUEUE_CONFIG.promote.queueName)
    private readonly queue: PromoteQueue,
  ) {}

  onApplicationBootstrap(): void {
    this.unsubscribe = this.convex.subscribe(
      api.album.uploads.toPromote,
      {},
      (uploads) => {
        this.latest = uploads;
        this.enqueueLatest();
      },
      (error) => this.logger.error(`Upload subscription: ${error.message}`),
    );
    this.resync = setInterval(() => this.enqueueLatest(), RESYNC_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.resync);
    this.unsubscribe?.();
  }

  private enqueueLatest(): void {
    this.enqueue(this.latest).catch((error: unknown) =>
      this.logger.error(`Couldn't queue uploads: ${messageOf(error)}`),
    );
  }

  private async enqueue(uploads: UploadToPromote[]): Promise<void> {
    if (uploads.length === 0) return;
    await this.queue.addBulk(
      uploads.map((upload) => ({
        name: JANKTM_QUEUE_CONFIG.promote.jobName,
        data: upload,
        opts: { jobId: `upload-${upload.uploadId}` },
      })),
    );
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
