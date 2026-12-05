#!/usr/bin/env node
// Checks a running embeddings worker end to end, through Redis: embeds a few messages (or images)
// and a query the way EmbeddingsClient.embed() does, then prints how the query ranks them.
//
// Usage:
//   node tools/scripts/embeddings/smoke-test.mjs ["query"]
//   node tools/scripts/embeddings/smoke-test.mjs --images <bucket> <key>... [--query "a cat"]
//
// The second form checks an image-role worker: it embeds the S3 objects, which the worker reads with
// its own credentials, and ranks them against the query.
//
// REDIS_URL comes from this folder's .env.local (nx setup environment), or the shell.
import { config } from 'dotenv';
import path from 'node:path';

import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';

import {
  EMBED_JOB_NAME,
  EMBEDDINGS_IMAGE_QUEUE_NAME,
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
const args = process.argv.slice(2);
const imageMode = args[0] === '--images';
let QUERY = 'who wants to play games later';
let INSTRUCTION =
  'Given a search query, retrieve Discord messages relevant to it';
/** What's ranked: each as a label and an embedding input. */
let documents = MESSAGES.map((message) => ({
  label: message,
  input: { type: 'text', content: message },
}));
if (imageMode) {
  const queryAt = args.indexOf('--query');
  const [bucket, ...keys] = args.slice(1, queryAt === -1 ? undefined : queryAt);
  if (!bucket || keys.length === 0) {
    console.error(
      'Usage: smoke-test.mjs --images <bucket> <key>... [--query "a cat"]',
    );
    process.exit(1);
  }
  QUERY = queryAt === -1 ? 'a cat' : args[queryAt + 1];
  INSTRUCTION = 'Retrieve images that match the description';
  documents = keys.map((key) => ({
    label: `s3://${bucket}/${key}`,
    input: { type: 'image', content: { bucket, key } },
  }));
} else if (args[0]) {
  QUERY = args[0];
}
const QUEUE_NAME = imageMode
  ? EMBEDDINGS_IMAGE_QUEUE_NAME
  : EMBEDDINGS_QUEUE_NAME;
// Images take about half a second each.
const TIMEOUT_MS = 30_000 + documents.length * 1000;

if (!process.env.REDIS_URL) {
  console.error('REDIS_URL is required');
  process.exit(1);
}
const connection = new Redis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,
});
const queue = new Queue(QUEUE_NAME, {
  connection,
  prefix: EMBEDDINGS_QUEUE_PREFIX,
});
const queueEvents = new QueueEvents(QUEUE_NAME, {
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
  const [result, query] = await Promise.all([
    embed({ inputs: documents.map((document) => document.input) }),
    embed({
      inputs: [{ type: 'text', content: QUERY }],
      instruction: INSTRUCTION,
    }),
  ]);
  console.log(
    `${result.model}, ${result.dimensions} dimensions, ${Date.now() - startTime}ms`,
  );
  console.log(imageMode ? 'images:' : 'messages:', result.analytics);
  console.log('query:', query.analytics);

  const queryVector = decodeVector(query.embeddings[0].vector);
  const ranked = result.embeddings
    .map((embedding, i) => {
      const { label } = documents[i];
      if (embedding.error) {
        return { score: -Infinity, label, error: embedding.error };
      }
      const vector = decodeVector(embedding.vector);
      const score = vector.reduce(
        (sum, value, j) => sum + value * queryVector[j],
        0,
      );
      return { score, label };
    })
    .sort((a, b) => b.score - a.score);
  console.log(`\n"${QUERY}"`);
  for (const { score, label, error } of ranked) {
    console.log(
      error
        ? `  failed (${error.code}: ${error.message})  ${label}`
        : `  ${score.toFixed(3)}  ${label}`,
    );
  }
} finally {
  await queueEvents.close();
  await queue.close();
  connection.disconnect();
}
