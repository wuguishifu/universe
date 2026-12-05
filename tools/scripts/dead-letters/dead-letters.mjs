#!/usr/bin/env node
// Lists, replays and dismisses dead letters: BullMQ jobs that failed for good, which workers using
// @libs/nest-dead-letter keep in Postgres (queue.dead_letter_jobs).
//
// Usage: node tools/scripts/dead-letters/dead-letters.mjs <command> [options]
//   list [--queue <name>] [--all]       unresolved ones, newest first (--all: resolved ones too)
//   show <id>                           one in full: its data, options and stack trace
//   replay <id...>                      adds each job to its queue again, then marks it resolved
//   dismiss <id...> [--reason <text>]   marks them resolved without replaying them
//
// A job that was a flow's child (it has a parent) can't be replayed here: its parent has already
// run, so a new job wouldn't reach it. Retry it through the parent's app instead, e.g. janktm-service's
// `POST /api/backups/retry`, then dismiss it.
//
// UNIVERSE_DB_CONNECTION_STRING and REDIS_URL come from this folder's .env.local
// (nx setup environment), or the shell.
import { config } from 'dotenv';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { Queue } from 'bullmq';
import postgres from 'postgres';

import { replayableOptions } from '../../../libs/nest/dead-letter/src/lib/final-failure.ts';

config({ path: path.join(import.meta.dirname, '.env.local'), quiet: true });

class UsageError extends Error {}

const USAGE =
  'usage: dead-letters.mjs list [--queue Q] [--all] | show <id> | replay <id...> | dismiss <id...> [--reason R]';

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      queue: { type: 'string' },
      all: { type: 'boolean', default: false },
      reason: { type: 'string', default: 'dismissed' },
    },
  });
} catch (error) {
  console.error(`${error.message}\n${USAGE}`);
  process.exit(1);
}
const {
  positionals: [command, ...args],
  values,
} = parsed;

const ids = args.map(Number);
if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
  console.error(`Dead letter IDs are positive integers\n${USAGE}`);
  process.exit(1);
}

const connectionString = process.env.UNIVERSE_DB_CONNECTION_STRING;
if (!connectionString) {
  console.error(
    'Set UNIVERSE_DB_CONNECTION_STRING (nx setup environment writes it)',
  );
  process.exit(1);
}
const sql = postgres(connectionString, { max: 1, onnotice: () => {} });

try {
  switch (command) {
    case 'list':
      await list();
      break;
    case 'show':
      if (ids.length !== 1) throw new UsageError();
      await show(ids[0]);
      break;
    case 'replay':
      if (ids.length === 0) throw new UsageError();
      await replay(ids);
      break;
    case 'dismiss':
      if (ids.length === 0) throw new UsageError();
      await dismiss(ids, values.reason);
      break;
    default:
      throw new UsageError();
  }
} catch (error) {
  console.error(error instanceof UsageError ? USAGE : error.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}

// MARK: commands

async function list() {
  const rows = await sql`
    select id, queue_prefix, queue_name, job_name, job_id, parent_key, failed_reason, failed_at,
           resolved_at, resolution
    from queue.dead_letter_jobs
    where (${values.all} or resolved_at is null)
      and (${values.queue ?? null}::text is null or queue_name = ${values.queue ?? null})
    order by failed_at desc
    limit 200
  `;
  if (rows.length === 0) {
    console.log(values.all ? 'No dead letters' : 'No unresolved dead letters');
    return;
  }
  for (const row of rows) {
    const state = row.resolved_at ? ` [${row.resolution}]` : '';
    const parent = row.parent_key ? ' (flow child)' : '';
    console.log(
      `${row.id}  ${row.failed_at.toISOString()}  ${row.queue_prefix}:${row.queue_name}  ${row.job_name} ${row.job_id}${parent}${state}`,
    );
    console.log(`    ${oneLine(row.failed_reason)}`);
  }
}

async function show(id) {
  const [row] =
    await sql`select * from queue.dead_letter_jobs where id = ${id}`;
  if (!row) throw new Error(`No dead letter ${id}`);
  console.log(JSON.stringify(row, null, 2));
}

async function replay(ids) {
  const rows = await sql`
    select * from queue.dead_letter_jobs where id in ${sql(ids)} order by id
  `;
  const found = new Set(rows.map((row) => Number(row.id)));
  for (const id of ids) {
    if (!found.has(id)) console.error(`${id}: no such dead letter`);
  }

  const queues = new Map();
  const queueFor = (prefix, name) => {
    const key = `${prefix}:${name}`;
    if (!queues.has(key)) {
      queues.set(
        key,
        new Queue(name, { prefix, connection: redisConnection() }),
      );
    }
    return queues.get(key);
  };
  try {
    for (const row of rows) {
      if (row.resolved_at) {
        console.error(`${row.id}: already resolved (${row.resolution})`);
        process.exitCode = 1;
        continue;
      }
      if (row.parent_key) {
        console.error(
          `${row.id}: a child of ${row.parent_key}, so retry it through that app (then dismiss it)`,
        );
        process.exitCode = 1;
        continue;
      }
      // A new ID, so a failed job still in Redis under the old one doesn't make this a no-op.
      const jobId = `${row.job_id}-replay-${row.id}`;
      const job = await queueFor(row.queue_prefix, row.queue_name).add(
        row.job_name,
        row.data,
        { ...replayableOptions(row.opts), jobId },
      );
      await sql`
        update queue.dead_letter_jobs
        set resolved_at = now(), resolution = ${`replayed as ${job.id}`}
        where id = ${row.id}
      `;
      console.log(`${row.id}: replayed as ${row.queue_name}/${job.id}`);
    }
  } finally {
    await Promise.all([...queues.values()].map((queue) => queue.close()));
  }
}

async function dismiss(ids, reason) {
  const rows = await sql`
    update queue.dead_letter_jobs
    set resolved_at = now(), resolution = ${reason}
    where id in ${sql(ids)} and resolved_at is null
    returning id
  `;
  const dismissed = new Set(rows.map((row) => Number(row.id)));
  for (const id of ids) {
    console.log(
      dismissed.has(id)
        ? `${id}: dismissed`
        : `${id}: not found or already resolved`,
    );
  }
}

// MARK: helpers

function redisConnection() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error('Set REDIS_URL (nx setup environment writes it)');
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    username: parsed.username || undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    family: 0,
  };
}

function oneLine(text) {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}
