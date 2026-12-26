/* eslint-disable no-console -- a command-line script */

/**
 * Queues descriptions for the current cuts that need one (none yet, failed, or from before
 * DESCRIPTION_VERSION), and embeddings for described cuts whose vector is missing or stale. The
 * service's workers do the rest. Each description is a Gemini call, so `--limit` is required
 * unless it's `--all`; a limited run spreads over every game and over cuts made by hand.
 *
 *   nx describe-cuts clipper-service --args="--limit=250 --dry-run"   (only count)
 *   nx describe-cuts clipper-service --args="--limit=250"
 *   nx describe-cuts clipper-service --args="--all --user=<convex user ID>"
 *   nx describe-cuts clipper-service --args="--limit=250 --requeue"
 *
 * `--requeue` also takes cuts that are already queued, for when their jobs were lost. Any whose job
 * wasn't lost can be paid for twice.
 *
 * Uses the service's environment (.env.local).
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { parseArgs } from 'node:util';

import { withLoggerOptions } from '@libs/nest-core';

import { EnvironmentService } from '../config/environment';
import { messageOf } from '../modules/common/message-of';
import { DescriptionsService } from '../modules/descriptions/descriptions.service';
import { spreadSample } from '../modules/descriptions/sample';
import { DescriptionsStore } from '../store/descriptions.store';

import { ScriptsModule } from './scripts.module';

const USAGE =
  'nx describe-cuts clipper-service --args="(--limit=<n> | --all) [--dry-run] [--user=<id>] [--requeue]"';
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
  const limit = values.all ? Infinity : Number(values.limit);
  if (!values.all && (!Number.isInteger(limit) || limit < 1)) {
    console.error(`Give a --limit, or --all\n\nUsage: ${USAGE}`);
    return 2;
  }

  const app = await NestFactory.createApplicationContext(
    ScriptsModule,
    withLoggerOptions(),
  );
  const logger = new Logger('DescribeCuts');
  try {
    const cuts = await app.get(DescriptionsStore).backlog({
      userId: values.user,
      model: app.get(EnvironmentService).environment.clipperEmbeddingModel,
    });
    const free = cuts.filter((cut) => values.requeue || !cut.queued);
    const undescribed = free.filter((cut) => !cut.described);
    const describe = spreadSample(undescribed, limit);
    const embed = free.filter((cut) => cut.needsEmbedding);
    const chosen = new Set(describe);
    const byGame: Record<string, number> = {};
    for (const { cutId, game } of undescribed) {
      if (!chosen.has(cutId)) continue;
      byGame[game ?? '(unknown)'] = (byGame[game ?? '(unknown)'] ?? 0) + 1;
    }
    console.log(
      JSON.stringify(
        {
          cuts: cuts.length,
          queued: cuts.filter((cut) => cut.queued).length,
          undescribed: undescribed.length,
          queueing: { describe: describe.length, embed: embed.length },
          byHand: undescribed.filter((c) => c.byHand && chosen.has(c.cutId))
            .length,
          byGame,
        },
        null,
        2,
      ),
    );
    if (values['dry-run']) return 0;

    const descriptions = app.get(DescriptionsService);
    let described = 0;
    for (let i = 0; i < describe.length; i += CHUNK) {
      described += await descriptions.describe(describe.slice(i, i + CHUNK), {
        requeue: values.requeue,
      });
    }
    let embedded = 0;
    for (const { cutId } of embed) {
      if (await descriptions.reembed(cutId)) embedded += 1;
    }
    logger.log(`Queued ${described} descriptions and ${embedded} embeddings`);
    return 0;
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
      all: { type: 'boolean', default: false },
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
