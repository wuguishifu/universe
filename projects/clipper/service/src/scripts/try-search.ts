/* eslint-disable no-console -- a command-line script */

/**
 * Prints the described cuts nearest in meaning to each search, with how far each is, to judge the
 * descriptions and set MAX_DISTANCE (modules/cuts/search.ts) by. `x` marks the ones past it, which
 * a real search leaves out.
 *
 *   nx try-search clipper-service --args="--user=<convex user ID> 'falling off a cliff' 'last alive'"
 *
 * Uses the service's environment (.env.local), and the embeddings worker.
 */
import { NestFactory } from '@nestjs/core';

import { parseArgs } from 'node:util';

import { withLoggerOptions } from '@libs/nest-core';
import { EmbeddingsClient } from '@platform/embeddings-client-nest';

import { EnvironmentService } from '../config/environment';
import { messageOf } from '../modules/common/message-of';
import { MAX_DISTANCE, SEARCH_INSTRUCTION } from '../modules/cuts/search';
import { CutsStore } from '../store/cuts.store';
import { DescriptionsStore } from '../store/descriptions.store';

import { ScriptsModule } from './scripts.module';

const USAGE =
  'nx try-search clipper-service --args="--user=<id> [--limit=<n>] <search>..."';
const EXIT_GRACE_MS = 1_000;

async function main(): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse();
  } catch (error) {
    console.error(`${messageOf(error)}\n\nUsage: ${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const limit = Number(values.limit);
  if (
    !values.user ||
    positionals.length === 0 ||
    !Number.isInteger(limit) ||
    limit < 1
  ) {
    console.error(`Usage: ${USAGE}`);
    return 2;
  }

  const app = await NestFactory.createApplicationContext(
    ScriptsModule,
    withLoggerOptions(),
  );
  try {
    const expected =
      app.get(EnvironmentService).environment.clipperEmbeddingModel;
    const cuts = app.get(CutsStore);
    for (const q of positionals) {
      const { vector, model } = await app
        .get(EmbeddingsClient)
        .embedQuery(q, { instruction: SEARCH_INSTRUCTION });
      if (model !== expected) {
        throw new Error(
          `The embeddings worker runs ${model}, but CLIPPER_EMBEDDING_MODEL is ${expected}`,
        );
      }
      const near = await cuts.distances(values.user, vector, model, limit);
      const texts = await app
        .get(DescriptionsStore)
        .texts(near.map(({ cutId }) => cutId));
      console.log(`\n"${q}"`);
      for (const { cutId, distance } of near) {
        const cut = await cuts.find(cutId);
        console.log(
          `${distance > MAX_DISTANCE ? 'x' : ' '} ${distance.toFixed(3)}  ${cut?.cut.title} (${cut?.clip.game ?? 'unknown game'}) ${cutId}\n           ${texts.get(cutId) ?? ''}`,
        );
      }
    }
    return 0;
  } catch (error) {
    console.error(messageOf(error));
    return 1;
  } finally {
    await app.close();
  }
}

function parse() {
  return parseArgs({
    options: {
      user: { type: 'string' },
      limit: { type: 'string', default: '10' },
    },
    allowPositionals: true,
    strict: true,
  });
}

void main().then((code) => {
  // Redis and Postgres clients can keep the process alive after close.
  setTimeout(() => process.exit(code), EXIT_GRACE_MS);
});
