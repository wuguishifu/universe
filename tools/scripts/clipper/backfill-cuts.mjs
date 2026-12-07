#!/usr/bin/env node
// Uploads a run export's cuts, with thumbnails made from them, to the keys their clipperCuts rows
// already point at, then saves each cut's size, duration and resolution, which is what lists it
// as its clip's. For cuts made by cutsFromRun (clipper/migrations.ts) from a run from before the
// pipeline cut anything: their rows exist, their files don't.
//
// Usage: node tools/scripts/clipper/backfill-cuts.mjs --dir <export dir> --run <runId> [options]
//   --dir <path>          the run export: a folder per game of `<title>-<job>-<n>.mp4` files
//   --run <id>            the clipperRuns ID the cuts are from
//   --limit <n>           only the first n cuts without files (oldest first)
//   --concurrency <n>     cuts uploaded at once (default 4)
//   --report <file>       write every cut that wasn't backfilled, and why, as JSON
//   --dry-run             match, probe and make thumbnails, but upload and save nothing
//
// A cut is found by the name the export gave it, or else by its clip job and number alone. Its
// file's duration has to be its moment's (an export's cuts aren't padded). An object already in
// the store at its size isn't uploaded again, and a cut is only saved once its video and thumbnail
// are both there, so it's safe to stop and rerun: a rerun picks up where it left off.
//
// CONVEX_URL, CLIPPER_CONVEX_SECRET and S3_* come from this folder's .env.local (nx setup
// environment), but the shell's win: set CONVEX_URL and CLIPPER_CONVEX_SECRET there for production.
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { createReadStream, existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  DURATION_TOLERANCE_SEC,
  expectedDurationSec,
  findFile,
  indexExport,
  makeThumbnail,
  probe,
  thumbnailSec,
} from './lib.mjs';

const envFile = path.join(import.meta.dirname, '.env.local');
// Doesn't override variables already set in the shell.
if (existsSync(envFile)) process.loadEnvFile(envFile);

const USAGE =
  'usage: backfill-cuts.mjs --dir DIR --run RUN_ID [--limit N] [--concurrency N] [--report FILE] [--dry-run]';

/** Cuts asked for per page, and processed and saved per batch (setCutFiles' most). */
const PAGE_SIZE = 200;
/** Multipart part size; small enough that a retried part is cheap. */
const PART_SIZE = 16 * 1024 * 1024;
/** Parts of one cut uploaded at once. */
const PART_CONCURRENCY = 4;
/** Times a cut's upload is tried before it's reported. Each part is retried within a try too. */
const UPLOAD_ATTEMPTS = 3;
/** How often progress is printed. */
const PROGRESS_MS = 15_000;
/** Examples of each problem printed at the end. */
const EXAMPLES = 5;

let values;
try {
  ({ values } = parseArgs({
    options: {
      dir: { type: 'string' },
      run: { type: 'string' },
      limit: { type: 'string' },
      concurrency: { type: 'string', default: '4' },
      report: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  }));
} catch (error) {
  fail(`${error.message}\n${USAGE}`);
}
if (!values.dir) fail(`--dir is required\n${USAGE}`);
if (!values.run) fail(`--run is required\n${USAGE}`);
const dir = values.dir;
const runId = values.run;
const limit = values.limit ? positiveInt('--limit', values.limit) : Infinity;
const concurrency = positiveInt('--concurrency', values.concurrency);
const dryRun = values['dry-run'];

const convexUrl = required('CONVEX_URL');
const secret = required('CLIPPER_CONVEX_SECRET');
const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobePath = process.env.FFPROBE_PATH || 'ffprobe';
const convex = new ConvexHttpClient(convexUrl);
const store = new S3Client({
  endpoint: required('S3_ENDPOINT'),
  region: required('S3_REGION'),
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  credentials: {
    accessKeyId: required('S3_ACCESS_KEY_ID'),
    secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
  },
  // Each request (so each part) is retried this many times before the upload fails.
  maxAttempts: 5,
  // Garage gives a multipart object's checksum as if it were the whole object's, so checking
  // responses by default fails; see libs/nest/s3's S3Service.
  responseChecksumValidation: 'WHEN_REQUIRED',
});
const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipper-backfill-'));

// MARK: plan

console.log(
  `${dryRun ? '[dry run] ' : ''}Backfilling run ${runId}'s cuts on ${convexUrl} from ${dir} to ${process.env.S3_ENDPOINT}…`,
);

const index = await indexExport(dir);
console.log(`${plural(index.size, 'file')} in the export.`);

/** Cuts that weren't backfilled, by reason. */
const problems = new Map();
const planned = [];
let cursor = null;
let isDone = false;
let limited = false;
let pending = 0;
while (!isDone) {
  const page = await convex.query(anyApi.clipper.backfill.cutsWithoutFiles, {
    secret,
    runId,
    paginationOpts: { numItems: PAGE_SIZE, cursor },
  });
  cursor = page.continueCursor;
  isDone = page.isDone;
  for (const cut of page.cuts) {
    pending++;
    if (planned.length + problemCount() >= limit) {
      limited = true;
      continue;
    }
    const found = findFile(index, cut);
    if ('problem' in found) addProblem(found.problem, cut);
    else planned.push({ cut, file: found.file, byTitle: found.byTitle });
  }
}
const byIdOnly = planned.filter((item) => !item.byTitle);
console.log(
  `${plural(pending, 'cut')} without files; backfilling ${planned.length}${limited ? ' (stopped at --limit)' : ''}, ${problemCount()} not found in the export.`,
);
if (byIdOnly.length > 0) {
  console.log(
    `  ${byIdOnly.length} found by clip job and number only (renamed since the export?), e.g. ${byIdOnly
      .slice(0, EXAMPLES)
      .map((item) => `"${item.cut.title}" = ${path.basename(item.file)}`)
      .join(', ')}`,
  );
}

// MARK: backfill

const counts = { uploaded: 0, alreadyThere: 0, saved: 0 };
const progress = { files: 0, bytes: 0, startedAt: Date.now() };
const totalBytes = await sumSizes(planned);
const timer = setInterval(printProgress, PROGRESS_MS);

for (let start = 0; start < planned.length; start += PAGE_SIZE) {
  const batch = planned.slice(start, start + PAGE_SIZE);
  const results = await mapConcurrent(batch, concurrency, backfill);
  const files = [];
  for (const [i, result] of results.entries()) {
    const { cut } = batch[i];
    if ('problem' in result) addProblem(result.problem, cut, result.detail);
    else files.push({ cutId: cut.cutId, ...result.file });
  }
  if (!dryRun && files.length > 0) {
    const { saved, skipped } = await convex.mutation(
      anyApi.clipper.backfill.setCutFiles,
      { secret, files },
    );
    counts.saved += saved;
    const byId = new Map(batch.map(({ cut }) => [cut.cutId, cut]));
    for (const { cutId, reason } of skipped) {
      // A cut that got a file meanwhile (say, a second run at once) is fine.
      if (reason !== 'has_file')
        addProblem(`convex: ${reason}`, byId.get(cutId));
    }
  }
  printProgress();
}
clearInterval(timer);
await rm(workDir, { recursive: true, force: true });

// MARK: summary

console.log('');
console.log(
  `${dryRun ? 'Checked' : 'Backfilled'} ${plural(planned.length, 'cut')}${limited ? ' (stopped at --limit)' : ''} in ${duration(Date.now() - progress.startedAt)}.`,
);
console.log(`  uploaded: ${counts.uploaded}`);
console.log(`  already in the store: ${counts.alreadyThere}`);
console.log(dryRun ? '  saved: none (dry run)' : `  saved: ${counts.saved}`);
for (const [reason, cuts] of problems) {
  console.log(`  ${reason}: ${cuts.length}`);
  for (const cut of cuts.slice(0, EXAMPLES)) {
    console.log(
      `    ${cut.cutId} "${cut.title}"${cut.detail ? ` (${cut.detail})` : ''}`,
    );
  }
}
if (values.report) {
  const report = {
    convexUrl,
    runId,
    dir,
    dryRun,
    counts,
    problems: Object.fromEntries(problems),
  };
  await writeFile(values.report, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nWrote ${values.report}`);
}
if (problemCount() > 0) process.exitCode = 1;

// MARK: one cut

/**
 * Probes a cut's file, checks it's the cut's, and uploads it and its thumbnail. Resolves with
 * `{ file }`, what to save, or `{ problem, detail? }`.
 */
async function backfill({ cut, file }) {
  let probed;
  try {
    probed = await probe(file, ffprobePath);
  } catch (error) {
    return {
      problem: 'unreadable file',
      detail: `${path.basename(file)}: ${error.message}`,
    };
  }
  const expected = expectedDurationSec(cut);
  if (Math.abs(probed.durationSec - expected) > DURATION_TOLERANCE_SEC) {
    return {
      problem: 'duration mismatch',
      detail: `${path.basename(file)} is ${probed.durationSec.toFixed(2)}s, the moment ${expected.toFixed(2)}s`,
    };
  }

  const thumbnailFile = path.join(workDir, `${cut.cutId}.jpg`);
  try {
    const thumbnailThere = await sizeInStore(cut.thumbnail);
    if (thumbnailThere === null) {
      await makeThumbnail(
        file,
        thumbnailSec(cut, probed.durationSec),
        thumbnailFile,
        ffmpegPath,
      );
    }
    if (dryRun) {
      progress.files++;
      return { file: probed };
    }

    if (thumbnailThere === null) {
      const body = await readFile(thumbnailFile);
      await retry(() =>
        store.send(
          new PutObjectCommand({
            ...object(cut.thumbnail),
            Body: body,
            ContentType: 'image/jpeg',
          }),
        ),
      );
    }
    if ((await sizeInStore(cut.video)) === probed.sizeBytes) {
      counts.alreadyThere++;
    } else {
      let sent = 0;
      await retry(async () => {
        progress.bytes -= sent;
        sent = 0;
        const upload = new Upload({
          client: store,
          params: {
            ...object(cut.video),
            Body: createReadStream(file),
            ContentType: 'video/mp4',
          },
          partSize: PART_SIZE,
          queueSize: PART_CONCURRENCY,
        });
        upload.on('httpUploadProgress', ({ loaded = 0 }) => {
          progress.bytes += loaded - sent;
          sent = loaded;
        });
        await upload.done();
      });
      counts.uploaded++;
    }
    progress.files++;
    return { file: probed };
  } catch (error) {
    return {
      problem: 'upload failed',
      detail: `${error.name}: ${error.message}`,
    };
  } finally {
    await rm(thumbnailFile, { force: true });
  }
}

// MARK: helpers

function object({ bucket, key }) {
  return { Bucket: bucket, Key: key };
}

/** The object's size, or null if it isn't there. */
async function sizeInStore(location) {
  try {
    const head = await store.send(new HeadObjectCommand(object(location)));
    return head.ContentLength ?? null;
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}

/** `fn`, tried up to UPLOAD_ATTEMPTS times. It builds its request each time: a stream can only be sent once. */
async function retry(fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= UPLOAD_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
}

async function sumSizes(items) {
  let total = 0;
  for (const { file } of items) total += (await stat(file)).size;
  return total;
}

function printProgress() {
  const elapsed = (Date.now() - progress.startedAt) / 1000;
  const rate = progress.bytes / Math.max(elapsed, 1);
  const left = totalBytes - progress.bytes;
  const eta =
    rate > 0 && !dryRun ? `, ${duration((left / rate) * 1000)} left` : '';
  console.log(
    `${progress.files}/${planned.length} cuts, ${gb(progress.bytes)}/${gb(totalBytes)} GB at ${(rate / 1e6).toFixed(1)} MB/s${eta}; ${problemCount()} problems`,
  );
}

function addProblem(reason, cut, detail) {
  const list = problems.get(reason) ?? [];
  list.push({
    cutId: cut?.cutId ?? '(unknown)',
    title: cut?.title,
    ...(detail ? { detail } : {}),
  });
  problems.set(reason, list);
}

function problemCount() {
  let n = 0;
  for (const list of problems.values()) n += list.length;
  return n;
}

/** `fn` over `items`, `limit` at a time, in order. */
async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

function gb(bytes) {
  return (bytes / 1e9).toFixed(1);
}

function duration(ms) {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60
    ? `${minutes}m`
    : `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}m`;
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function required(name) {
  const value = process.env[name];
  if (!value) fail(`${name} is not set (in the shell or ${envFile})`);
  return value;
}

function positiveInt(flag, value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0)
    fail(`${flag} must be a positive integer`);
  return n;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
