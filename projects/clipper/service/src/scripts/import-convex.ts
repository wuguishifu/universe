/* eslint-disable no-console -- a command-line script */

/**
 * Moves clipper's data from a Convex export into the `clipper` Postgres schema, once, while
 * clipper-service is stopped:
 *
 *   nx convex convex-app -- export --prod --path <export>.zip   (then unzip it)
 *   nx import-convex clipper-service --args="<export dir>"
 *   nx import-convex clipper-service --args="<export dir> --verify"   (only compare)
 *
 * The export directory is absolute, or relative to projects/clipper/service.
 *
 * It reads only the export's clipper tables (`clipperClips`, `clipperRuns`, `clipperClipJobs`,
 * `clipperCuts`, `clipperSettings`), and refuses to run once the schema has any clips or runs. It
 * writes everything in one transaction, then compares what's in Postgres with the export, and exits
 * non-zero if anything differs.
 *
 * - Every row gets a new UUIDv7 made from its `_creationTime`, so IDs still sort by creation. S3
 *   keys keep the Convex IDs they were made with; rows store where their files are.
 * - Clips with no owner (made with the API token) go to `--owner <userId>`, or to the only user
 *   any clip has.
 * - Convex kept each clip job's totals, not its attempts: each becomes one attempt with them.
 * - A clip job's segments become rows, and each cut points at the segment it was cut from.
 * - Medal's `legacy` hashes and `clipperDailySpend` aren't kept: spend is the attempts' sum.
 *
 * Uses UNIVERSE_DB_CONNECTION_STRING (from .env.local). Anywhere but localhost it also needs
 * `--yes`.
 */
import { count, eq, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';

import {
  clipperClipJobAttempts,
  clipperClipJobs,
  clipperClips,
  clipperCuts,
  clipperRuns,
  clipperSegments,
  clipperSettings,
} from '@projects/clipper-db-schema';

const BATCH = 1000;

// What the export's documents hold: the Convex tables' fields (platform/convex/app/convex/clipper/
// tables.ts), with every number a float.
type Location = { bucket: string; key: string };
type Usage = {
  input: number;
  audioInput: number;
  output: number;
  thinking: number;
};
type ConvexSegment = {
  startSec: number;
  endSec: number;
  title: string;
  category: (typeof clipperSegments.$inferInsert)['category'];
  confidence: number;
  reasoning: string;
};
type ConvexRun = {
  _id: string;
  _creationTime: number;
  label?: string;
  source: 'manual' | 'auto';
  options: Record<string, unknown>;
  promptVersion: number;
  status: 'running' | 'finished' | 'cancelled';
  counts: Record<string, number>;
  found: number;
  spendUsd: number;
  finishedAt?: number;
};
type ConvexClip = {
  _id: string;
  _creationTime: number;
  userId?: string;
  durationSec: number;
  originalPath: string;
  game?: string;
  recordedAt?: string;
  checksumCrc64nvme?: string;
  sizeBytes?: number;
  proxy?: Location;
  raw?: Location & { sizeBytes: number };
  upload?: { uploadId: string; startedAt: number };
  pipeline?: {
    clipJobId: string;
    stage: (typeof clipperClips.$inferInsert)['pipelineStage'] & string;
    error?: string;
    failedAt?: (typeof clipperClips.$inferInsert)['pipelineStage'] & string;
    updatedAt: number;
  };
};
type ConvexClipJob = {
  _id: string;
  _creationTime: number;
  runId: string;
  clipId: string;
  state: (typeof clipperClipJobs.$inferInsert)['state'] & string;
  attempts: number;
  outcome?:
    | { status: 'found'; segments: ConvexSegment[] }
    | { status: 'not_found'; reason: string };
  error?: string;
  usage: Usage;
  costUsd: number;
  latencyMs?: number;
  startedAt?: number;
  finishedAt?: number;
};
type ConvexCut = {
  _id: string;
  _creationTime: number;
  clipJobId: string;
  clipId: string;
  index: number;
  title: string;
  category: string;
  video: Location;
  thumbnail: Location;
  sizeBytes?: number;
  durationSec?: number;
  width?: number;
  height?: number;
  embed?: Location & { sizeBytes: number; width: number; height: number };
  visibility: 'private' | 'public';
  visibilityVersion: number;
  supersededAt?: number;
};
type ConvexSettings = {
  userId: string;
  defaultCutVisibility: 'private' | 'public';
};

type Export = {
  runs: ConvexRun[];
  clips: ConvexClip[];
  jobs: ConvexClipJob[];
  cuts: ConvexCut[];
  settings: ConvexSettings[];
};

type Db = PostgresJsDatabase;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    owner: { type: 'string' },
    verify: { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
  },
});

async function main() {
  const [exportDir] = positionals;
  if (!exportDir) {
    throw new Error(
      'Pass the unzipped Convex export: nx import-convex clipper-service --args="<dir>"',
    );
  }

  // `nx import-convex` runs from the project directory, where `nx setup environment` writes it.
  const envFile = resolve('.env.local');
  if (existsSync(envFile)) loadEnvFile(envFile);
  const connectionString = process.env.UNIVERSE_DB_CONNECTION_STRING;
  if (!connectionString) {
    throw new Error(
      'UNIVERSE_DB_CONNECTION_STRING is not set. Run `nx setup environment` first.',
    );
  }
  const target = new URL(connectionString);
  // URL keeps an IPv6 host's brackets.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  if (!local && !values.yes) {
    throw new Error(
      `${target.hostname}${target.pathname} isn't local: pass --yes to use it`,
    );
  }

  const data = readExport(resolve(exportDir));
  const client = postgres(connectionString, { max: 1 });
  const db = drizzle(client);
  try {
    console.log(`Database: ${target.hostname}${target.pathname}`);
    console.log(
      `Export: ${data.clips.length} clips, ${data.runs.length} runs, ${data.jobs.length} clip jobs, ${data.cuts.length} cuts, ${data.settings.length} settings`,
    );
    if (!values.verify) await importAll(db, data, values.owner);
    const problems = await verify(db, data);
    if (problems.length > 0) {
      console.error(`\n${problems.length} differences:`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log('\nPostgres matches the export.');
    }
  } finally {
    await client.end();
  }
}

function readExport(dir: string): Export {
  const table = <T>(name: string): T[] => {
    const file = join(dir, name, 'documents.jsonl');
    if (!existsSync(file))
      throw new Error(`${file} is missing: is ${dir} an unzipped export?`);
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.trim())
      .map((line): T => JSON.parse(line));
  };
  return {
    runs: table<ConvexRun>('clipperRuns'),
    clips: table<ConvexClip>('clipperClips'),
    jobs: table<ConvexClipJob>('clipperClipJobs'),
    cuts: table<ConvexCut>('clipperCuts'),
    settings: table<ConvexSettings>('clipperSettings'),
  };
}

async function importAll(db: Db, data: Export, ownerArg: string | undefined) {
  const owners = new Set(
    data.clips.flatMap((clip) => (clip.userId ? [clip.userId] : [])),
  );
  const owner = ownerArg ?? (owners.size === 1 ? [...owners][0] : undefined);
  const ownerless = data.clips.filter((clip) => !clip.userId).length;
  if (ownerless > 0 && !owner) {
    throw new Error(
      `${ownerless} clips have no owner and the export has ${owners.size} users: pass --owner <userId>`,
    );
  }

  const ids = new Map<string, string>();
  const idFor = (doc: { _id: string; _creationTime: number }) => {
    const id = uuidv7(Math.floor(doc._creationTime));
    ids.set(doc._id, id);
    return id;
  };
  const mapped = (convexId: string) => {
    const id = ids.get(convexId);
    if (!id) throw new Error(`Nothing in the export has ID ${convexId}`);
    return id;
  };
  const at = (ms: number | undefined) =>
    ms === undefined ? null : new Date(ms);
  const int = (n: number | undefined) =>
    n === undefined ? null : Math.round(n);

  const runs = data.runs.map((run) => ({
    id: idFor(run),
    label: run.label ?? null,
    source: run.source,
    options: run.options,
    promptVersion: Math.round(run.promptVersion),
    cancelledAt:
      run.status === 'cancelled'
        ? new Date(run.finishedAt ?? run._creationTime)
        : null,
    createdAt: new Date(run._creationTime),
  }));
  const clips = data.clips.map((clip) => ({
    id: idFor(clip),
    userId: clip.userId ?? owner ?? '',
    durationSec: clip.durationSec,
    originalPath: clip.originalPath,
    game: clip.game ?? null,
    recordedAt: clip.recordedAt ?? null,
    checksumCrc64nvme: clip.checksumCrc64nvme ?? null,
    sizeBytes: int(clip.sizeBytes),
    rawBucket: clip.raw?.bucket ?? null,
    rawKey: clip.raw?.key ?? null,
    rawSizeBytes: int(clip.raw?.sizeBytes),
    proxyBucket: clip.proxy?.bucket ?? null,
    proxyKey: clip.proxy?.key ?? null,
    uploadId: clip.upload?.uploadId ?? null,
    uploadStartedAt: at(clip.upload?.startedAt),
    createdAt: new Date(clip._creationTime),
  }));
  const jobs = data.jobs.map((job) => ({
    id: idFor(job),
    runId: mapped(job.runId),
    clipId: mapped(job.clipId),
    state: job.state,
    outcome: job.outcome?.status ?? null,
    notFoundReason:
      job.outcome?.status === 'not_found' ? job.outcome.reason : null,
    error: job.error ?? null,
    startedAt: at(job.startedAt),
    finishedAt: at(job.finishedAt),
    createdAt: new Date(job._creationTime),
  }));
  const attempts = data.jobs.flatMap((job) => {
    if (job.attempts === 0 && job.costUsd === 0) return [];
    return [
      {
        clipJobId: mapped(job._id),
        attempt: Math.max(1, Math.round(job.attempts)),
        inputTokens: Math.round(job.usage.input),
        audioInputTokens: Math.round(job.usage.audioInput),
        outputTokens: Math.round(job.usage.output),
        thinkingTokens: Math.round(job.usage.thinking),
        costUsd: job.costUsd,
        latencyMs: int(job.latencyMs),
        error: job.state === 'failed' ? (job.error ?? null) : null,
        startedAt: new Date(job.startedAt ?? job._creationTime),
        // An attempt still going when the export was taken never ended.
        finishedAt:
          job.state === 'queued' || job.state === 'processing'
            ? null
            : at(job.finishedAt),
      },
    ];
  });
  const segmentIds = new Map<string, string>();
  const segments = data.jobs.flatMap((job) => {
    if (job.outcome?.status !== 'found') return [];
    return job.outcome.segments.map((segment, index) => {
      const id = uuidv7(Math.floor(job._creationTime));
      segmentIds.set(`${job._id}/${index}`, id);
      return { id, clipJobId: mapped(job._id), index, ...segment };
    });
  });
  const cuts = data.cuts.map((cut) => {
    const segmentId = segmentIds.get(
      `${cut.clipJobId}/${Math.round(cut.index)}`,
    );
    if (!segmentId) {
      throw new Error(
        `Cut ${cut._id} is of segment ${cut.index} of ${cut.clipJobId}, which isn't in the export`,
      );
    }
    if (cut.sizeBytes === undefined) {
      throw new Error(
        `Cut ${cut._id} has no file: upload its files before moving it`,
      );
    }
    return {
      id: idFor(cut),
      segmentId,
      clipId: mapped(cut.clipId),
      title: cut.title,
      videoBucket: cut.video.bucket,
      videoKey: cut.video.key,
      thumbnailBucket: cut.thumbnail.bucket,
      thumbnailKey: cut.thumbnail.key,
      sizeBytes: Math.round(cut.sizeBytes),
      durationSec: cut.durationSec ?? null,
      width: int(cut.width),
      height: int(cut.height),
      embedBucket: cut.embed?.bucket ?? null,
      embedKey: cut.embed?.key ?? null,
      embedSizeBytes: int(cut.embed?.sizeBytes),
      embedWidth: int(cut.embed?.width),
      embedHeight: int(cut.embed?.height),
      visibility: cut.visibility,
      visibilityVersion: Math.round(cut.visibilityVersion),
      supersededAt: at(cut.supersededAt),
      createdAt: new Date(cut._creationTime),
    };
  });
  const settings = data.settings.map((row) => ({
    userId: row.userId,
    defaultCutVisibility: row.defaultCutVisibility,
  }));

  await db.transaction(async (tx) => {
    const [clipCount] = await tx.select({ n: count() }).from(clipperClips);
    const [runCount] = await tx.select({ n: count() }).from(clipperRuns);
    if ((clipCount?.n ?? 0) > 0 || (runCount?.n ?? 0) > 0) {
      throw new Error(
        'The clipper schema already has clips or runs: nothing was imported',
      );
    }

    await insertAll(tx, clipperRuns, runs);
    await insertAll(tx, clipperClips, clips);
    await insertAll(tx, clipperClipJobs, jobs);
    await insertAll(tx, clipperClipJobAttempts, attempts);
    await insertAll(tx, clipperSegments, segments);
    await insertAll(tx, clipperCuts, cuts);
    await insertAll(tx, clipperSettings, settings);

    // Clips point at their pipeline's clip job, which had to be inserted after them.
    for (const clip of data.clips) {
      const { pipeline } = clip;
      if (!pipeline) continue;
      await tx
        .update(clipperClips)
        .set({
          pipelineClipJobId: mapped(pipeline.clipJobId),
          pipelineStage: pipeline.stage,
          pipelineFailedStage: pipeline.failedAt ?? null,
          pipelineError: pipeline.error ?? null,
          pipelineUpdatedAt: new Date(pipeline.updatedAt),
        })
        .where(eq(clipperClips.id, mapped(clip._id)));
    }
  });
  console.log(
    `Imported ${runs.length} runs, ${clips.length} clips, ${jobs.length} clip jobs, ${attempts.length} attempts, ${segments.length} segments, ${cuts.length} cuts, ${settings.length} settings`,
  );
}

async function insertAll<T extends Record<string, unknown>>(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  table: Parameters<Db['insert']>[0],
  rows: T[],
) {
  for (let i = 0; i < rows.length; i += BATCH) {
    await tx.insert(table).values(rows.slice(i, i + BATCH));
  }
}

/** What doesn't match between Postgres and the export, by S3 keys, which both have. */
async function verify(db: Db, data: Export): Promise<string[]> {
  const problems: string[] = [];
  const expect = (what: string, actual: unknown, expected: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      problems.push(
        `${what}: Postgres has ${JSON.stringify(actual)}, the export ${JSON.stringify(expected)}`,
      );
    }
  };
  const counts = await db.execute<{ table: string; n: number }>(sql`
    select 'runs' as table, count(*)::int as n from ${clipperRuns}
    union all select 'clips', count(*)::int from ${clipperClips}
    union all select 'clip jobs', count(*)::int from ${clipperClipJobs}
    union all select 'cuts', count(*)::int from ${clipperCuts}
    union all select 'settings', count(*)::int from ${clipperSettings}
    union all select 'segments', count(*)::int from ${clipperSegments}`);
  const countOf = (table: string) =>
    counts.find((row) => row.table === table)?.n ?? 0;

  expect('runs', countOf('runs'), data.runs.length);
  expect('clips', countOf('clips'), data.clips.length);
  expect('clip jobs', countOf('clip jobs'), data.jobs.length);
  expect('cuts', countOf('cuts'), data.cuts.length);
  expect('settings', countOf('settings'), data.settings.length);
  expect(
    'segments',
    countOf('segments'),
    data.jobs.reduce(
      (n, job) =>
        n + (job.outcome?.status === 'found' ? job.outcome.segments.length : 0),
      0,
    ),
  );

  const [spend] = await db
    .select({
      usd: sql<number>`coalesce(sum(${clipperClipJobAttempts.costUsd}), 0)`.mapWith(
        Number,
      ),
    })
    .from(clipperClipJobAttempts);
  const exportSpend = data.jobs.reduce((usd, job) => usd + job.costUsd, 0);
  expect(
    'total spend (USD, to 6 places)',
    (spend?.usd ?? 0).toFixed(6),
    exportSpend.toFixed(6),
  );

  // Each run's clip jobs by state, and how many found something, against the run's own counts.
  const byRun = await db.execute<{
    createdMs: number;
    state: string;
    n: number;
    found: number;
  }>(sql`
    select extract(epoch from r.created_at)::float8 * 1000 as "createdMs", j.state::text as state,
      count(*)::int as n,
      count(*) filter (where j.outcome = 'found')::int as found
    from ${clipperRuns} r join ${clipperClipJobs} j on j.run_id = r.id
    group by r.id, j.state`);
  for (const run of data.runs) {
    // Runs are matched by when they were made: the import keeps that to the millisecond.
    const rows = byRun.filter(
      (row) => Math.abs(row.createdMs - run._creationTime) < 1,
    );
    const counts = Object.fromEntries(
      Object.entries(run.counts)
        .filter(([, n]) => n > 0)
        .map(([state, n]) => [state, Math.round(n)]),
    );
    expect(
      `run "${run.label ?? run._id}" clip jobs by state`,
      Object.fromEntries(rows.map((row) => [row.state, row.n]).sort()),
      Object.fromEntries(Object.entries(counts).sort()),
    );
    expect(
      `run "${run.label ?? run._id}" found`,
      rows.reduce((n, row) => n + row.found, 0),
      Math.round(run.found),
    );
  }

  // Every cut, by where its video is: what the library and share pages show.
  const cuts = await db.execute<{
    video_key: string;
    title: string;
    category: string;
    visibility: string;
    visibility_version: number;
    superseded: boolean;
    user_id: string;
    game: string | null;
    recorded_at: string | null;
  }>(sql`
    select c.video_key, c.title, s.category::text as category, c.visibility::text as visibility,
      c.visibility_version, c.superseded_at is not null as superseded, cl.user_id, cl.game,
      to_char(cl.recorded_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') as recorded_at
    from ${clipperCuts} c
    join ${clipperSegments} s on s.id = c.segment_id
    join ${clipperClips} cl on cl.id = c.clip_id`);
  const byKey = new Map(cuts.map((cut) => [cut.video_key, cut]));
  const clipsById = new Map(data.clips.map((clip) => [clip._id, clip]));
  let mismatched = 0;
  for (const cut of data.cuts) {
    const row = byKey.get(cut.video.key);
    const clip = clipsById.get(cut.clipId);
    const actual = row && {
      title: row.title,
      category: row.category,
      visibility: row.visibility,
      visibilityVersion: row.visibility_version,
      superseded: row.superseded,
      game: row.game,
      recordedAt: row.recorded_at,
      owned: !clip?.userId || row.user_id === clip.userId,
    };
    const expected = {
      title: cut.title,
      category: cut.category,
      visibility: cut.visibility,
      visibilityVersion: Math.round(cut.visibilityVersion),
      superseded: cut.supersededAt !== undefined,
      game: clip?.game ?? null,
      recordedAt: clip?.recordedAt ? padMillis(clip.recordedAt) : null,
      owned: true,
    };
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      if (mismatched++ < 10) {
        problems.push(
          `cut ${cut.video.key}: Postgres has ${JSON.stringify(actual)}, the export ${JSON.stringify(expected)}`,
        );
      }
    }
  }
  if (mismatched > 10) problems.push(`…and ${mismatched - 10} more cuts`);
  return problems;
}

/** "2026-03-21T17:11:41" and "…41.44" as Postgres's to_char writes them, with three decimals. */
function padMillis(recordedAt: string): string {
  const [whole, fraction = ''] = recordedAt.split('.');
  return `${whole}.${fraction.padEnd(3, '0').slice(0, 3)}`;
}

/** A UUIDv7 for `ms`: its time in the first 48 bits, then random bits, so they sort by time. */
function uuidv7(ms: number): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(ms, 0, 6);
  bytes[6] = 0x70 | ((bytes[6] ?? 0) & 0x0f);
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

main().catch((error: unknown) => {
  // Drizzle's own message is only the query; what Postgres said is its cause.
  console.error(error, error instanceof Error ? error.cause : undefined);
  process.exitCode = 1;
});
