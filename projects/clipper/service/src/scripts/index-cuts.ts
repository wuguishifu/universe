/* eslint-disable no-console -- a command-line script */

/**
 * Queues indexing for search for every current cut that needs it: cuts from before indexing,
 * failed ones, ones transcribed before TRANSCRIPT_VERSION, and ones whose vector is missing or
 * stale (a new CLIPPER_EMBEDDING_MODEL, or a change to what's embedded). The service's workers do
 * the rest; this only queues.
 *
 *   nx index-cuts clipper-service --args="--dry-run"      (only count)
 *   nx index-cuts clipper-service --args="--limit=20"     (try a few first)
 *   nx index-cuts clipper-service --args="--user=<convex user ID>"
 *   nx index-cuts clipper-service --args="--requeue"      (also what's queued, if its jobs were lost)
 *
 * Uses the service's environment (.env.local). Transcriptions share the transcription worker with
 * everything else that uses it, so run a big backlog when nothing else needs it.
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { parseArgs } from 'node:util';

import { withLoggerOptions } from '@libs/nest-core';

import { EnvironmentService } from '../config/environment';
import { planBacklog } from '../modules/indexing/backlog';
import { TRANSCRIPT_VERSION } from '../modules/indexing/index-document';
import {
  IndexingService,
  messageOf,
} from '../modules/indexing/indexing.service';
import { IndexStore } from '../store/index.store';

import { ScriptsModule } from './scripts.module';

const USAGE =
  'nx index-cuts clipper-service --args="[--dry-run] [--limit=<n>] [--user=<id>] [--requeue]"';
/** Cuts claimed and queued at a time. */
const CHUNK = 100;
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
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    console.error(`--limit must be a positive integer\n\nUsage: ${USAGE}`);
    return 2;
  }
  const requeue = values.requeue === true;

  const app = await NestFactory.createApplicationContext(
    ScriptsModule,
    withLoggerOptions(),
  );
  const logger = new Logger('IndexCuts');
  try {
    const model = app.get(EnvironmentService).environment.clipperEmbeddingModel;
    const backlog = await app
      .get(IndexStore)
      .backlog({ userId: values.user, model });
    const plan = planBacklog(backlog, {
      transcriptVersion: TRANSCRIPT_VERSION,
      requeue,
      limit,
    });
    console.log(
      JSON.stringify(
        {
          cuts: backlog.length,
          model,
          transcriptVersion: TRANSCRIPT_VERSION,
          ...plan.counts,
          queueing: {
            transcribe: plan.transcribe.length,
            embed: plan.embed.length,
          },
        },
        null,
        2,
      ),
    );
    if (values['dry-run']) return 0;

    const indexing = app.get(IndexingService);
    let transcribing = 0;
    let failed = 0;
    for (let start = 0; start < plan.transcribe.length; start += CHUNK) {
      const queued = await indexing.indexCuts(
        plan.transcribe.slice(start, start + CHUNK),
        { requeue },
      );
      transcribing += queued.queued;
      failed += queued.failed;
    }
    let embedding = 0;
    for (const cutId of plan.embed) {
      try {
        if (await indexing.reembed(cutId)) embedding += 1;
      } catch (error) {
        failed += 1;
        logger.error(
          `Couldn't queue cut ${cutId}'s embedding: ${messageOf(error)}`,
        );
      }
    }
    logger.log(
      `Queued ${transcribing} transcriptions and ${embedding} embeddings` +
        (failed > 0
          ? `; ${failed} couldn't be queued (run again with --requeue)`
          : ''),
    );
    return failed > 0 ? 1 : 0;
  } catch (error) {
    logger.error(messageOf(error));
    return 1;
  } finally {
    await app.close();
  }
}

function parse() {
  return parseArgs({
    options: {
      'dry-run': { type: 'boolean', default: false },
      limit: { type: 'string' },
      user: { type: 'string' },
      requeue: { type: 'boolean', default: false },
    },
    strict: true,
  });
}

void main().then((code) => {
  // Redis and Postgres clients can keep the process alive after close.
  setTimeout(() => process.exit(code), EXIT_GRACE_MS);
});
