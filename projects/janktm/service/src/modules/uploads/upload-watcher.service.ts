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
 * Watches Convex for uploads that are all up and queues a `promote` job for each. Convex can't
 * reach this service (it's Tailscale-only), so it subscribes out instead. Every instance does:
 * the job ID is the upload's, so an upload is only queued once while its job is around.
 */
@Injectable()
export class UploadWatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(UploadWatcher.name);
  private unsubscribe: (() => void) | undefined;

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
        this.enqueue(uploads).catch((error: unknown) =>
          this.logger.error(`Couldn't queue uploads: ${messageOf(error)}`),
        );
      },
      (error) => this.logger.error(`Upload subscription: ${error.message}`),
    );
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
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
