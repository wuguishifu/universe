import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type Queue } from 'bullmq';

import { api } from '@platform/convex-contracts';

import { JANKTM_QUEUE_CONFIG, type JanktmJobData } from '../../queues/queue';
import { ConvexService } from '../common/convex.service';

type TaskQueue = Queue<JanktmJobData<'task'>>;

/**
 * How often the latest tasks are queued again: catches a queue write that failed, or a job that
 * ended without its task being taken off (it ran out of attempts, and failed jobs are removed at
 * once for this), once that job is gone.
 */
const RESYNC_MS = 2 * 60 * 1000;

/**
 * Watches Convex for tasks the app left (`albumTasks`) and queues a `task` job for each, like
 * UploadWatcher does for uploads. Every instance does: the job ID is the task's.
 */
@Injectable()
export class TaskWatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TaskWatcher.name);
  private unsubscribe: (() => void) | undefined;
  private resync: ReturnType<typeof setInterval> | undefined;
  private latest: string[] = [];

  constructor(
    private readonly convex: ConvexService,
    @Inject(JANKTM_QUEUE_CONFIG.task.queueName)
    private readonly queue: TaskQueue,
  ) {}

  onApplicationBootstrap(): void {
    this.unsubscribe = this.convex.subscribe(
      api.album.tasks.pending,
      {},
      (taskIds) => {
        this.latest = taskIds;
        this.enqueueLatest();
      },
      (error) => this.logger.error(`Task subscription: ${error.message}`),
    );
    this.resync = setInterval(() => this.enqueueLatest(), RESYNC_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.resync);
    this.unsubscribe?.();
  }

  private enqueueLatest(): void {
    if (this.latest.length === 0) return;
    this.queue
      .addBulk(
        this.latest.map((taskId) => ({
          name: JANKTM_QUEUE_CONFIG.task.jobName,
          data: { taskId },
          opts: { jobId: `task-${taskId}` },
        })),
      )
      .catch((error: unknown) =>
        this.logger.error(
          `Couldn't queue tasks: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
  }
}
