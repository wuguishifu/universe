#!/usr/bin/env node
// Checks a running embeddings worker end to end, through Redis: embeds a few messages and a query
// the way EmbeddingsClient.embed() does, then prints how the query ranks the messages.
//
// Usage: node tools/scripts/embeddings/smoke-test.mjs ["query"]
//
// REDIS_URL comes from this folder's .env.local (nx setup environment), or the shell.
import { config } from 'dotenv';
import path from 'node:path';

import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';

import {
  EMBED_JOB_NAME,
  EMBEDDINGS_QUEUE_NAME,
  EMBEDDINGS_QUEUE_PREFIX,
} from '../../../platform/embeddings/contracts/src/lib/constants.ts';
import { decodeVector } from '../../../platform/embeddings/contracts/src/lib/vectors.ts';

config({ path: path.join(import.meta.dirname, '.env.local'), quiet: true });

const MESSAGES = [
  'anyone up for ranked tonight? need a 5th',
  'the server will be down for maintenance from 2-4am',
  'I finally finished the sourdough, crust came out perfect',
  'does anyone know why my docker build keeps failing on pnpm install?',
  "Reminder: rent is due on the 1st, venmo me if you haven't",
  'my cat knocked my coffee onto the keyboard',
];
const QUERY = process.argv[2] ?? 'who wants to play games later';
const INSTRUCTION =
  'Given a search query, retrieve Discord messages relevant to it';
const TIMEOUT_MS = 30_000;

if (!process.env.REDIS_URL) {
  console.error('REDIS_URL is required');
  process.exit(1);
}
const connection = new Redis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,
});
const queue = new Queue(EMBEDDINGS_QUEUE_NAME, {
  connection,
  prefix: EMBEDDINGS_QUEUE_PREFIX,
});
const queueEvents = new QueueEvents(EMBEDDINGS_QUEUE_NAME, {
  connection: connection.options,
  prefix: EMBEDDINGS_QUEUE_PREFIX,
});

async function embed(data) {
  const job = await queue.add(EMBED_JOB_NAME, data, {
    attempts: 1,
    removeOnComplete: { age: 60 },
    removeOnFail: { age: 60 * 60 },
  });
  return await job.waitUntilFinished(queueEvents, TIMEOUT_MS);
}

try {
  await queueEvents.waitUntilReady();
  const startTime = Date.now();
  const [messages, query] = await Promise.all([
    embed({ inputs: MESSAGES }),
    embed({ inputs: [QUERY], instruction: INSTRUCTION }),
  ]);
  console.log(
    `${messages.model}, ${messages.dimensions} dimensions, ${Date.now() - startTime}ms`,
  );
  console.log('messages:', messages.analytics);
  console.log('query:', query.analytics);

  const queryVector = decodeVector(query.embeddings[0].vector);
  const ranked = messages.embeddings
    .map((embedding, i) => {
      const vector = decodeVector(embedding.vector);
      const score = vector.reduce(
        (sum, value, j) => sum + value * queryVector[j],
        0,
      );
      return { score, message: MESSAGES[i] };
    })
    .sort((a, b) => b.score - a.score);
  console.log(`\n"${QUERY}"`);
  for (const { score, message } of ranked) {
    console.log(`  ${score.toFixed(3)}  ${message}`);
  }
} finally {
  await queueEvents.close();
  await queue.close();
  connection.disconnect();
}
