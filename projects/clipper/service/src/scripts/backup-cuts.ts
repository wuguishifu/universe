/* eslint-disable no-console -- a command-line script */

/**
 * Backs up every kept cut that has no backup, without waiting for the hourly job to get to it (see
 * KeepService). The running service and backups-worker do the work; this queues it, a few at a time,
 * until there's none left.
 *
 *   nx backup-cuts clipper-service --args="--dry-run"   (only count)
 *   nx backup-cuts clipper-service
 *   nx backup-cuts clipper-service --args="--in-flight=100"
 *
 * It's safe to stop and run again, and to run alongside the hourly job: each cut is queued once.
 * Each run keeps up to `--in-flight` queued at a time, so other apps' backups, which share the queue, don't
 * wait behind all of them. Cuts whose backup failed in the last day are left for the hourly job.
 *
 * Uses the service's environment (.env.local). CLIPPER_BACKUP_BUCKET has to be the running
 * service's, so it only goes on if a cut has been backed up there before.
 */
import { NestFactory } from '@nestjs/core';

import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { withLoggerOptions } from '@libs/nest-core';

import { EnvironmentService } from '../config/environment';
import { messageOf } from '../modules/common/message-of';
import { CutBackupsService } from '../modules/keep/cut-backups.service';
import {
  type BackupProgress,
  CutBackupsStore,
} from '../store/cut-backups.store';

import { ScriptsModule } from './scripts.module';

const USAGE =
  'nx backup-cuts clipper-service --args="[--dry-run] [--in-flight=<n>]"';
const POLL_MS = 2_000;
const REPORT_MS = 15_000;
/** Each failure sends a notification, so it stops queueing before there are many. */
const MAX_FAILURES = 5;
/** How many times in a row none of what's due can be queued before it gives up. */
const MAX_IDLE_ROUNDS = 5;
/** Long enough for Redis and Postgres to finish closing. */
const EXIT_GRACE_MS = 1_000;

async function main(): Promise<number> {
  let values: ReturnType<typeof parse>['values'];
  try {
    values = parse().values;
  } catch (error) {
    console.error(`${messageOf(error)}\n\nUsage: ${USAGE}`);
    return 2;
  }
  const inFlight = Number(values['in-flight']);
  if (!Number.isInteger(inFlight) || inFlight < 1) {
    console.error(`--in-flight is a whole number from 1\n\nUsage: ${USAGE}`);
    return 2;
  }

  const app = await NestFactory.createApplicationContext(
    ScriptsModule,
    withLoggerOptions(),
  );
  try {
    const store = app.get(CutBackupsStore);
    const { clipperBackupBucket: bucket } =
      app.get(EnvironmentService).environment;
    const startedAt = new Date();
    const start = await store.progress(startedAt);
    console.log(`Backing up to ${bucket}: ${describe(start)}`);
    if (!(await store.hasBackupIn(bucket))) {
      console.error(
        `No cut has been backed up to ${bucket} yet. Check that CLIPPER_BACKUP_BUCKET is the running service's; if it is, let the hourly job make the first backup.`,
      );
      return 1;
    }
    if (values['dry-run']) return 0;
    return await backUpAll(store, app.get(CutBackupsService), {
      start,
      startedAt,
      inFlight,
    });
  } catch (error) {
    console.error(messageOf(error));
    return 1;
  } finally {
    await app.close();
  }
}

async function backUpAll(
  store: CutBackupsStore,
  backups: CutBackupsService,
  {
    start,
    startedAt,
    inFlight,
  }: { start: BackupProgress; startedAt: Date; inFlight: number },
): Promise<number> {
  let reportedAt = startedAt.getTime();
  let idleRounds = 0;
  for (;;) {
    const now = await store.progress(startedAt);
    if (now.failedSince >= MAX_FAILURES) {
      console.error(
        `Stopped: ${now.failedSince} backups failed. cut_backups.error says why. ${describe(now)}`,
      );
      return 1;
    }
    const { toBackUp } = await store.due({
      backups: Math.max(0, inFlight - now.queued),
      deletes: 0,
    });
    if (toBackUp.length === 0 && now.queued === 0) {
      console.log(`Done: ${describe(now)}`);
      return now.left === 0 ? 0 : 1;
    }
    let queued = 0;
    for (const cutId of toBackUp) {
      if (await backups.backUp(cutId)) queued += 1;
    }
    // Once can be the hourly job, or another run of this, getting to them first.
    idleRounds = queued === 0 && now.queued === 0 ? idleRounds + 1 : 0;
    if (idleRounds >= MAX_IDLE_ROUNDS) {
      console.error("Stopped: couldn't queue any (see above)");
      return 1;
    }
    if (Date.now() - reportedAt >= REPORT_MS) {
      reportedAt = Date.now();
      console.log(`${describe(now)}${timeLeft(start, now, startedAt)}`);
    }
    await sleep(POLL_MS);
  }
}

function describe(progress: BackupProgress): string {
  const { backedUp, queued, failed, left, leftBytes } = progress;
  const gb = (leftBytes / 1e9).toFixed(1);
  return `${backedUp} backed up, ${left} left (${gb} GB; ${queued} queued, ${failed} failed)`;
}

/** How long what's left takes at the speed so far. */
function timeLeft(
  start: BackupProgress,
  now: BackupProgress,
  startedAt: Date,
): string {
  const doneBytes = start.leftBytes - now.leftBytes;
  if (doneBytes <= 0) return '';
  const bytesPerMs = doneBytes / (Date.now() - startedAt.getTime());
  const minutes = Math.ceil(now.leftBytes / bytesPerMs / 60_000);
  const mbps = Math.round((bytesPerMs * 8 * 1_000) / 1e6);
  return `, about ${minutes} min to go at ${mbps} Mbps`;
}

function parse() {
  return parseArgs({
    options: {
      'dry-run': { type: 'boolean', default: false },
      'in-flight': { type: 'string', default: '20' },
    },
    strict: true,
  });
}

void main().then((code) => {
  // Redis and Postgres clients can keep the process alive after close.
  setTimeout(() => process.exit(code), EXIT_GRACE_MS);
});
