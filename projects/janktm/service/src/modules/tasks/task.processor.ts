import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';
import { api } from '@platform/convex-contracts';

import { EnvironmentService } from '../../config/environment';
import { JANKTM_QUEUE_CONFIG, type JanktmJob } from '../../queues/queue';
import { BackupService } from '../backups/backup.service';
import { ConvexService } from '../common/convex.service';
import { ProcessingService } from '../processing/processing.service';

import { partitionDeletable } from './deletable';

/**
 * Does a task from Convex's `albumTasks`, as Convex has it now, then takes it off. Everything a
 * task does is safe to do again, so a retry (or a task seen twice) starts over. A failure that a
 * retry can't fix fails the task in Convex, which takes it out of `pending`; any other failure
 * is retried, and once the job's out of attempts, TaskWatcher adds it again.
 */
@UniverseProcessor(JANKTM_QUEUE_CONFIG, 'task', { concurrency: 4 })
export class TaskProcessor extends WorkerHost {
  private readonly logger = new Logger(TaskProcessor.name);

  constructor(
    private readonly convex: ConvexService,
    private readonly s3: S3Service,
    private readonly processing: ProcessingService,
    private readonly backups: BackupService,
    private readonly environmentService: EnvironmentService,
  ) {
    super();
  }

  override async process(job: JanktmJob<'task'>): Promise<void> {
    const { taskId } = job.data;
    const task = await this.convex.query(api.album.tasks.get, { taskId });
    // Done already (by another instance, or before a retry).
    if (!task) return;

    if (task.kind === 'queue') {
      await this.processing.enqueue(task.toQueue);
      await this.backups.enqueue(task.toBackup);
    } else {
      const { albumOriginalsBucket, albumDerivedBucket } =
        this.environmentService.environment;
      const { deletable, refused } = partitionDeletable(task.objects, {
        originals: albumOriginalsBucket,
        derived: albumDerivedBucket,
      });
      if (refused.length > 0) {
        // Left in Convex, so it can be looked into; nothing of it is deleted.
        const message = `Task ${taskId} would delete what tasks never may: ${refused.map((o) => `s3://${o.bucket}/${o.key}`).join(', ')}`;
        this.logger.error(message);
        await this.convex.mutation(api.album.tasks.fail, {
          taskId,
          error: message,
        });
        throw new UnrecoverableError(message);
      }
      const keysByBucket = new Map<string, string[]>();
      for (const { bucket, key } of deletable) {
        keysByBucket.set(bucket, [...(keysByBucket.get(bucket) ?? []), key]);
      }
      for (const [bucket, keys] of keysByBucket) {
        await this.s3.deleteObjects({ bucket, keys });
      }
      this.logger.log(`Task ${taskId}: deleted ${deletable.length} object(s)`);
    }
    await this.convex.mutation(api.album.tasks.done, { taskId });
  }
}
