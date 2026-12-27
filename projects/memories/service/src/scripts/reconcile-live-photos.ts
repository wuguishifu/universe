/* eslint-disable no-console -- a command-line script */
/**
 * Merges Live Photos that were uploaded as two items (a HEIC or JPEG, and its MOV) into one photo
 * with motion, as uploads make them now:
 *
 *   nx reconcile-live-photos memories-service                                       (dry run)
 *   nx reconcile-live-photos memories-service --args="--yes --service-url <url>"    (merges)
 *
 * A photo and a video are a pair when they're in the same albums, their names differ only in
 * extension (ignoring case, and no other item has that name), and Apple gave both the same
 * content identifier, read from S3 with a few ranged GETs per file.
 *
 * Merging a pair, in one transaction: the video's original becomes the photo's motion, and the
 * photo takes the video's capture time if only the video's has an offset (as promoting a Live
 * Photo upload does). An album whose cover was the video gets the photo. The video item goes,
 * and its derivatives go to `pending_deletes`, which the service's upkeep deletes. Its backup copy
 * stays in the backup store, and so does its record (`item_backups`): backups only copy originals,
 * so it's the motion's only copy there.
 *
 * Then it asks the service (`items/reprocess`, with API_TOKEN) to process every photo that has
 * motion but no hover loop yet (and no job underway), so a run that stopped halfway, or a job that
 * failed, is finished by the next. It asks for all of a photo's derivatives, not just the hover
 * loop: a service from before hover-only requests worked fails those.
 *
 * Uses UNIVERSE_DB_CONNECTION_STRING, S3_* and API_TOKEN (from .env.local).
 */
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import postgres from 'postgres';

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';

import { readContentIdentifier } from '@libs/photos-library-media';

const SCHEMA = 'memories';
const READ_CONCURRENCY = 8;
/** Most items one reprocess takes. */
const REPROCESS_BATCH = 500;

const { values } = parseArgs({
  options: {
    yes: { type: 'boolean', default: false },
    'service-url': { type: 'string' },
  },
});

type Candidate = {
  albumTitle: string;
  photoId: string;
  photoName: string;
  photoBucket: string;
  photoKey: string;
  photoSize: number;
  videoId: string;
  videoName: string;
  videoBucket: string;
  videoKey: string;
  videoSize: number;
};

type Checked = Candidate & { photoLiveId?: string; videoLiveId?: string };

async function main() {
  const serviceUrl = values['service-url']?.replace(/\/+$/, '');
  if (values.yes && !serviceUrl) {
    throw new Error(
      "--yes needs --service-url, the service's base URL, to queue the hover loops",
    );
  }

  // `nx reconcile-live-photos` runs from the project directory, where `nx setup environment`
  // writes it.
  const envFile = resolve('.env.local');
  if (existsSync(envFile)) loadEnvFile(envFile);
  const env = (name: string) => {
    const value = process.env[name];
    if (!value) {
      throw new Error(
        `${name} is not set. Run \`nx setup environment\` first.`,
      );
    }
    return value;
  };

  const target = new URL(env('UNIVERSE_DB_CONNECTION_STRING'));
  console.log(`Database: ${target.hostname}${target.pathname}`);
  const sql = postgres(env('UNIVERSE_DB_CONNECTION_STRING'), { max: 1 });
  const s3 = new S3Client({
    endpoint: env('S3_ENDPOINT'),
    region: env('S3_REGION'),
    credentials: {
      accessKeyId: env('S3_ACCESS_KEY_ID'),
      secretAccessKey: env('S3_SECRET_ACCESS_KEY'),
    },
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  });

  try {
    const candidates = await findCandidates(sql);
    console.log(`${candidates.length} photos with a MOV of the same name`);
    const ambiguous = await findAmbiguous(sql);
    if (ambiguous.length > 0) {
      console.log(
        `  (and ${plural(ambiguous.length, 'name')} left alone, which more than one photo or video in an album has:)`,
      );
      for (const { albumTitle, fileNames } of ambiguous) {
        console.log(`    ${albumTitle}: ${fileNames}`);
      }
    }
    const checked = await readIds(s3, candidates);
    const pairs = checked.filter(
      (c) => c.photoLiveId !== undefined && c.photoLiveId === c.videoLiveId,
    );
    const notPairs = checked.filter((c) => !pairs.includes(c));
    console.log(`  ${pairs.length} are Live Photos (their IDs match)`);
    if (notPairs.length > 0) {
      console.log(`  ${notPairs.length} aren't, and stay two items:`);
      for (const c of notPairs) {
        console.log(
          `    ${c.albumTitle}: ${c.photoName} + ${c.videoName} (${whyNot(c)})`,
        );
      }
    }

    if (!values.yes) {
      const waiting = await photosWithoutHover(sql);
      console.log(
        `\nDry run: pass --yes --service-url <url> to merge the ${pairs.length}` +
          (waiting.length > 0
            ? ` (and queue hover loops for ${plural(waiting.length, 'photo')} with motion but none yet).`
            : '.'),
      );
      return;
    }

    let merged = 0;
    for (const pair of pairs) {
      if (await merge(sql, pair)) merged++;
    }
    console.log(`\nMerged ${merged} Live Photos.`);

    const waiting = await photosWithoutHover(sql);
    if (waiting.length === 0) {
      console.log('Every photo with motion has its hover loop.');
      return;
    }
    const apiToken = env('API_TOKEN');
    for (let i = 0; i < waiting.length; i += REPROCESS_BATCH) {
      const itemIds = waiting.slice(i, i + REPROCESS_BATCH);
      const res = await fetch(`${serviceUrl}/api/items/reprocess`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiToken}`,
          'content-type': 'application/json',
        },
        // Every derivative that applies (stills and the hover loop), which any service can make.
        body: JSON.stringify({ itemIds }),
      });
      if (res.status !== 202) {
        throw new Error(
          `Reprocess failed (${res.status}): ${await res.text()}. Run again to retry.`,
        );
      }
      const body: unknown = await res.json();
      const reprocessId =
        typeof body === 'object' && body !== null && 'reprocessId' in body
          ? String(body.reprocessId)
          : '?';
      console.log(
        `Queued hover loops for ${plural(itemIds.length, 'photo')} (reprocess ${reprocessId})`,
      );
    }
  } finally {
    s3.destroy();
    await sql.end();
  }
}

/**
 * Each ready photo (HEIC or JPEG, no motion yet) with a ready MOV of the same name in its album,
 * where no other photo or video has that name, there or in any other album the two are in.
 */
async function findCandidates(sql: postgres.Sql): Promise<Candidate[]> {
  const items = sql(`${SCHEMA}.items`);
  const albumItems = sql(`${SCHEMA}.album_items`);
  const albums = sql(`${SCHEMA}.albums`);
  const rows = await sql<Candidate[]>`
    with named as (
      select i.*, ai.album_id as in_album,
        lower(regexp_replace(i.file_name, '\\.[^.]*$', '')) as base,
        lower(substring(i.file_name from '\\.([^.]*)$')) as ext
      from ${items} i
      join ${albumItems} ai on ai.item_id = i.id
      where i.status = 'ready'
    ),
    groups as (
      select in_album, base
      from named
      group by in_album, base
      having count(*) = 2
        and count(*) filter (
          where kind = 'photo' and ext in ('heic', 'heif', 'jpg', 'jpeg') and motion_key is null
        ) = 1
        and count(*) filter (where kind = 'video' and ext = 'mov') = 1
    ),
    crowded as (
      select in_album, base from named group by in_album, base having count(*) > 2
    )
    -- Once for a pair that's in several albums.
    select distinct on (p.id, v.id) a.title as "albumTitle",
      p.id as "photoId", p.file_name as "photoName",
      p.original_bucket as "photoBucket", p.original_key as "photoKey",
      p.original_size_bytes::float8 as "photoSize",
      v.id as "videoId", v.file_name as "videoName",
      v.original_bucket as "videoBucket", v.original_key as "videoKey",
      v.original_size_bytes::float8 as "videoSize"
    from groups g
    join named p on p.in_album = g.in_album and p.base = g.base and p.kind = 'photo'
    join named v on v.in_album = g.in_album and v.base = g.base and v.kind = 'video'
    join ${albums} a on a.id = g.in_album
    where not exists (
      select 1 from named n
      join crowded c on c.in_album = n.in_album and c.base = n.base
      where n.id in (p.id, v.id)
    )
    order by p.id, v.id, a.title`;
  return [...rows].sort(
    (a, b) =>
      a.albumTitle.localeCompare(b.albumTitle) ||
      a.photoName.localeCompare(b.photoName),
  );
}

/**
 * Names that a ready MOV has in an album along with more than one other photo or video, so which
 * photo it goes with can't be told (e.g. IMG_1.HEIC, IMG_1.JPG and IMG_1.MOV).
 */
async function findAmbiguous(
  sql: postgres.Sql,
): Promise<{ albumTitle: string; fileNames: string }[]> {
  const items = sql(`${SCHEMA}.items`);
  const albumItems = sql(`${SCHEMA}.album_items`);
  const albums = sql(`${SCHEMA}.albums`);
  const rows = await sql<{ albumTitle: string; fileNames: string }[]>`
    select a.title as "albumTitle", string_agg(i.file_name, ', ' order by i.file_name) as "fileNames"
    from ${items} i
    join ${albumItems} ai on ai.item_id = i.id
    join ${albums} a on a.id = ai.album_id
    where i.status = 'ready'
    group by a.title, a.id, lower(regexp_replace(i.file_name, '\\.[^.]*$', ''))
    having count(*) > 2
      and count(*) filter (where i.kind = 'video' and i.file_name ~* '\\.mov$') > 0
      and count(*) filter (where i.kind = 'photo') > 0
    order by a.title, 2`;
  return [...rows];
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** Both halves' Live Photo IDs, read from S3 a few at a time. */
async function readIds(
  s3: S3Client,
  candidates: Candidate[],
): Promise<Checked[]> {
  const read =
    (bucket: string, key: string) =>
    async (start: number, end: number): Promise<Uint8Array> => {
      const res = await s3.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          Range: `bytes=${start}-${end}`,
        }),
      );
      if (!res.Body) throw new Error(`No body for ${bucket}/${key}`);
      return await res.Body.transformToByteArray();
    };
  const checked: Checked[] = new Array(candidates.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < candidates.length) {
      const i = next++;
      const c = candidates[i];
      if (!c) continue;
      const [photoLiveId, videoLiveId] = await Promise.all([
        readContentIdentifier(
          { name: c.photoName, size: c.photoSize },
          read(c.photoBucket, c.photoKey),
        ),
        readContentIdentifier(
          { name: c.videoName, size: c.videoSize },
          read(c.videoBucket, c.videoKey),
        ),
      ]);
      checked[i] = { ...c, photoLiveId, videoLiveId };
      if (++done % 50 === 0) console.log(`  read ${done}/${candidates.length}`);
    }
  };
  await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
  return checked;
}

function whyNot({ photoLiveId, videoLiveId }: Checked): string {
  if (photoLiveId === undefined && videoLiveId === undefined) {
    return 'neither has a Live Photo ID';
  }
  if (photoLiveId === undefined) return 'the photo has no Live Photo ID';
  if (videoLiveId === undefined) return 'the video has no Live Photo ID';
  return 'their Live Photo IDs differ';
}

/**
 * Merges one pair. False if either item changed since it was found, or they aren't in the same
 * albums (they're left alone).
 */
async function merge(sql: postgres.Sql, pair: Checked): Promise<boolean> {
  const items = sql(`${SCHEMA}.items`);
  const albumItems = sql(`${SCHEMA}.album_items`);
  const albums = sql(`${SCHEMA}.albums`);
  const derivatives = sql(`${SCHEMA}.derivatives`);
  const pendingDeletes = sql(`${SCHEMA}.pending_deletes`);
  return await sql.begin(async (tx) => {
    const rows = await tx<
      {
        id: string;
        albumIds: string[];
        motionKey: string | null;
        originalBucket: string;
        originalKey: string;
        originalEtag: string;
        originalSizeBytes: number;
        hdr: boolean | null;
        takenAt: Date;
        takenAtSource: string;
      }[]
    >`
      select id, motion_key as "motionKey",
        array(
          select album_id::text from ${albumItems} where item_id = ${items}.id order by album_id
        ) as "albumIds",
        original_bucket as "originalBucket", original_key as "originalKey",
        original_etag as "originalEtag", original_size_bytes::float8 as "originalSizeBytes",
        hdr, taken_at as "takenAt", taken_at_source::text as "takenAtSource"
      from ${items}
      where id in (${pair.photoId}, ${pair.videoId})
      for update`;
    const photo = rows.find((row) => row.id === pair.photoId);
    const video = rows.find((row) => row.id === pair.videoId);
    if (
      !photo ||
      !video ||
      photo.motionKey !== null ||
      video.originalKey !== pair.videoKey
    ) {
      console.log(`  Skipped ${pair.photoName}: it changed meanwhile`);
      return false;
    }
    if (photo.albumIds.join() !== video.albumIds.join()) {
      console.log(
        `  Skipped ${pair.photoName}: its video isn't in all the same albums`,
      );
      return false;
    }
    // The video's creationdate has the offset a photo's EXIF can lack.
    const takeVideoTime =
      video.takenAtSource === 'metadata' &&
      photo.takenAtSource !== 'metadata' &&
      photo.takenAtSource !== 'sidecar';

    await tx`
      insert into ${pendingDeletes} (bucket, key)
      select bucket, key from ${derivatives} where item_id = ${video.id}
      on conflict do nothing`;
    await tx`
      update ${albums} set cover_item_id = ${photo.id}
      where cover_item_id = ${video.id}`;
    await tx`
      update ${items} set
        motion_bucket = ${video.originalBucket},
        motion_key = ${video.originalKey},
        motion_etag = ${video.originalEtag},
        motion_size_bytes = ${video.originalSizeBytes},
        motion_hdr = ${video.hdr},
        taken_at = ${takeVideoTime ? video.takenAt : photo.takenAt},
        taken_at_source = ${takeVideoTime ? video.takenAtSource : photo.takenAtSource}::${sql(`${SCHEMA}.taken_at_source`)}
      where id = ${photo.id}`;
    await tx`delete from ${items} where id = ${video.id}`;
    return true;
  });
}

/**
 * Ready photos with motion and no hover loop, which a reprocess makes, unless one's already
 * underway.
 */
async function photosWithoutHover(sql: postgres.Sql): Promise<string[]> {
  const items = sql(`${SCHEMA}.items`);
  const derivatives = sql(`${SCHEMA}.derivatives`);
  const itemJobs = sql(`${SCHEMA}.item_jobs`);
  const rows = await sql<{ id: string }[]>`
    select i.id from ${items} i
    where i.kind = 'photo' and i.status = 'ready' and i.motion_key is not null
      and not exists (
        select 1 from ${derivatives} d where d.item_id = i.id and d.kind = 'hover'
      )
      and not exists (
        select 1 from ${itemJobs} j where j.item_id = i.id and j.state = 'queued'
      )
    order by i.id`;
  return rows.map((row) => row.id);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
