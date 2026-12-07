// The parts of backfill-cuts.mjs that don't touch Convex or S3: finding a cut's file in a run
// export, probing it, and making its thumbnail and embed.
import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** How far a file's duration can be from its moment's before it's taken to be another cut's. */
export const DURATION_TOLERANCE_SEC = 0.5;

/** As wide as clipper-service's thumbnails (PRESETS.thumbnail in its pipeline-requests.ts). */
const THUMBNAIL_MAX_WIDTH = 1280;
/** JPEG quality, 2 (best) to 31, as clipper-service's. */
const THUMBNAIL_QUALITY = 3;

/** clipper-service's embed settings (PRESETS.embed in its pipeline-requests.ts). */
const EMBED = {
  maxWidth: 1280,
  maxHeight: 720,
  preset: 'slow',
  crf: 22,
  audioKbps: 128,
  targetBytes: 15 * 1024 * 1024,
  minMaxrateKbps: 2000,
};

/**
 * What a run export names a cut's file: its title's slug cut to 50 characters, the last 6
 * characters of its clip job's ID, and its place in the clip job's segments counting from 1.
 * For example `the-game-won-t-let-me-dab-8g4tck-1.mp4`.
 */
export function exportFileName({ title, clipJobId, index }) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return `${slug}-${clipJobId.slice(-6)}-${index + 1}.mp4`;
}

/** The key a file is found by when its title doesn't match (e.g. a cut renamed since). */
function idKey(clipJobSuffix, n) {
  return `${clipJobSuffix}-${n}`;
}

/**
 * The MP4s in a run export (a folder per game), by file name and by clip job suffix and number.
 * Skips macOS's `._` files.
 *
 * @throws if two folders have a file of the same name, which would make matching ambiguous.
 */
export async function indexExport(dir) {
  const byName = new Map();
  const byId = new Map();
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const folder = path.join(dir, entry.name);
    for (const name of await readdir(folder)) {
      if (name.startsWith('.') || !name.endsWith('.mp4')) continue;
      const file = path.join(folder, name);
      if (byName.has(name)) {
        throw new Error(
          `${name} is in two folders: ${byName.get(name)}, ${file}`,
        );
      }
      byName.set(name, file);
      const match = /-([a-z0-9]{6})-(\d+)\.mp4$/.exec(name);
      if (match) {
        const key = idKey(match[1], Number(match[2]));
        byId.set(key, [...(byId.get(key) ?? []), file]);
      }
    }
  }
  return { byName, byId, size: byName.size };
}

/**
 * A cut's file in the export: the one named for it, or else the only one with its clip job and
 * number. Resolves `{ file, byTitle }` or `{ problem }`.
 */
export function findFile(index, cut) {
  const named = index.byName.get(exportFileName(cut));
  if (named) return { file: named, byTitle: true };
  const candidates =
    index.byId.get(idKey(cut.clipJobId.slice(-6), cut.index + 1)) ?? [];
  if (candidates.length === 1) return { file: candidates[0], byTitle: false };
  return {
    problem:
      candidates.length === 0
        ? 'no file'
        : 'ambiguous (several files with its clip job and number, none with its title)',
  };
}

/**
 * How long a cut of a moment is when cut exactly to it: from its start to its end, or the
 * original's end if that's sooner.
 */
export function expectedDurationSec({ startSec, endSec, clipDurationSec }) {
  const end =
    clipDurationSec === null ? endSec : Math.min(endSec, clipDurationSec);
  return end - Math.max(0, startSec);
}

/**
 * Where in a cut its thumbnail is taken: the middle of its moment, as clipper-service does, but
 * inside the file (an export's cuts have no padding, and can end early with the original).
 */
export function thumbnailSec({ startSec, endSec }, fileDurationSec) {
  const middle = (endSec - startSec) / 2;
  return Math.max(0, Math.min(middle, fileDurationSec - 0.05));
}

/** A file's size, duration, and first video stream's size. */
export async function probe(file, ffprobePath = 'ffprobe') {
  const [{ size }, { stdout }] = await Promise.all([
    stat(file),
    run(ffprobePath, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      file,
    ]),
  ]);
  const { format, streams } = JSON.parse(stdout);
  const video = streams.find((stream) => stream.codec_type === 'video');
  const durationSec = Number(format.duration);
  if (!video || !Number.isFinite(durationSec)) {
    throw new Error('no video stream or duration');
  }
  return {
    sizeBytes: size,
    durationSec,
    width: video.width,
    height: video.height,
  };
}

/** Writes the frame `atSec` into `file` to `out`, as a JPEG the size of clipper-service's. */
export async function makeThumbnail(file, atSec, out, ffmpegPath = 'ffmpeg') {
  await run(ffmpegPath, [
    '-v',
    'error',
    '-y',
    '-ss',
    atSec.toFixed(3),
    '-i',
    file,
    '-map',
    '0:v:0',
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
    '-q:v',
    String(THUMBNAIL_QUALITY),
    out,
  ]);
  const { size } = await stat(out);
  if (size === 0) throw new Error('ffmpeg wrote an empty thumbnail');
}

/** The embed's bitrate cap for a cut of `durationSec`, as clipper-service's `embedMaxrate`. */
export function embedMaxrate(durationSec) {
  const budgetKbps = (EMBED.targetBytes * 8) / 1000 / durationSec;
  return Math.max(
    EMBED.minMaxrateKbps,
    Math.floor(budgetKbps - EMBED.audioKbps),
  );
}

/**
 * Writes `file`'s embed to `out`: the small copy link previews play, made the way clipper-service
 * makes it (720p H.264, only the first audio track).
 */
export async function makeEmbed(file, durationSec, out, ffmpegPath = 'ffmpeg') {
  const maxrate = embedMaxrate(durationSec);
  // prettier-ignore
  await run(ffmpegPath, [
    '-v', 'error', '-y',
    // Decodes in hardware where there is some; the originals are 4K.
    '-hwaccel', 'auto',
    '-i', file,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', `scale=w='min(iw,${EMBED.maxWidth})':h='min(ih,${EMBED.maxHeight})':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,format=yuv420p`,
    '-c:v', 'libx264', '-preset', EMBED.preset, '-crf', String(EMBED.crf), '-profile:v', 'high',
    '-maxrate', `${maxrate}k`, '-bufsize', `${maxrate * 2}k`,
    '-c:a', 'aac', '-b:a', `${EMBED.audioKbps}k`, '-ac', '2',
    '-movflags', '+faststart',
    out,
  ], { maxBuffer: 16 * 1024 * 1024 });
  const { size } = await stat(out);
  if (size === 0) throw new Error('ffmpeg wrote an empty embed');
}
