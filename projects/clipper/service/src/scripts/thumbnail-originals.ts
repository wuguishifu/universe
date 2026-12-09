/* eslint-disable no-console -- a command-line script */

/**
 * Makes a thumbnail for each original that's still uploaded without one: originals from before the
 * recorder uploaded thumbnails. Runs ffmpeg here on a signed URL to the original, seeking to its
 * middle, so only that part of the original is downloaded. Best effort: one that fails is logged
 * and skipped, and running it again tries again.
 *
 *   nx thumbnail-originals clipper-service --args="--dry-run"    (only list them)
 *   nx thumbnail-originals clipper-service --args="--limit=2"
 *   nx thumbnail-originals clipper-service --args="--no-hwaccel"  (decode without VideoToolbox)
 *
 * Uses the service's environment (.env.local), and FFMPEG_PATH.
 */
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { runProcess, withLoggerOptions } from '@libs/nest-core';
import { S3Module, S3Service } from '@libs/nest-s3';
import { UniverseDbModule } from '@libs/nest-universe-db';
import { createRawThumbnailS3Key } from '@projects/clipper-contracts';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { messageOf } from '../modules/indexing/indexing.service';
import { PRESETS } from '../modules/pipeline/pipeline-requests';
import { OriginalsStore } from '../store/originals.store';
import { StoreModule } from '../store/store.module';

const USAGE =
  'nx thumbnail-originals clipper-service --args="[--dry-run] [--limit=<n>] [--no-hwaccel]"';
/** Seeking a URL can take a few range requests; this only catches a stuck ffmpeg. */
const FFMPEG_TIMEOUT_MS = 2 * 60_000;
/** Long enough for Postgres to finish closing. */
const EXIT_GRACE_MS = 1_000;

/** Postgres and S3, nothing else. */
@Module({
  imports: [
    EnvironmentModule,
    UniverseDbModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        connectionString: environment.universeDbConnectionString,
      }),
    }),
    S3Module.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.s3,
    }),
    StoreModule,
  ],
})
class ThumbnailOriginalsModule {}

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

  const app = await NestFactory.createApplicationContext(
    ThumbnailOriginalsModule,
    withLoggerOptions(),
  );
  const logger = new Logger('ThumbnailOriginals');
  const dir = await mkdtemp(join(tmpdir(), 'clipper-thumbnails-'));
  try {
    const { environment } = app.get(EnvironmentService);
    const store = app.get(OriginalsStore);
    const s3 = app.get(S3Service);
    const clips = (await store.withoutThumbnails()).slice(0, limit);
    console.log(`${clips.length} originals without a thumbnail`);
    if (values['dry-run']) {
      for (const clip of clips) console.log(`  ${clip.id} ${clip.game ?? ''}`);
      return 0;
    }

    let failed = 0;
    let gone = 0;
    for (const clip of clips) {
      if (!clip.rawBucket || !clip.rawKey) continue;
      const output = join(dir, `${clip.id}.jpg`);
      try {
        const url = await s3.getSignedUrl(
          { bucket: clip.rawBucket, key: clip.rawKey },
          { inline: true, expiresInSeconds: 60 * 60 },
        );
        // prettier-ignore
        await runProcess(
          environment.ffmpegPath,
          [
            '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
            ...(values['no-hwaccel'] ? [] : ['-hwaccel', 'videotoolbox']),
            // Seeking before the input skips straight to the middle, with range requests.
            '-ss', (clip.durationSec / 2).toFixed(3),
            '-i', url,
            '-frames:v', '1',
            '-vf', `scale='min(${PRESETS.thumbnail.maxWidth},iw)':-2`,
            '-q:v', String(PRESETS.thumbnail.quality),
            output,
          ],
          { timeoutMs: FFMPEG_TIMEOUT_MS },
        );
        const thumbnail = {
          bucket: clip.rawBucket,
          key: createRawThumbnailS3Key(clip.id),
        };
        await s3.putObject({
          ...thumbnail,
          data: await readFile(output),
          contentType: 'image/jpeg',
        });
        if (!(await store.recordThumbnail(clip.id, thumbnail))) {
          // Its original was deleted (cut, or on its own) while ffmpeg ran.
          await s3.deleteObjects({
            bucket: thumbnail.bucket,
            keys: [thumbnail.key],
          });
          logger.log(`Clip ${clip.id}: its original was deleted meanwhile`);
          gone += 1;
          continue;
        }
        logger.log(`Clip ${clip.id}: thumbnail made`);
      } catch (error) {
        failed += 1;
        logger.error(`Clip ${clip.id}: ${messageOf(error)}`);
      }
    }
    logger.log(
      `Made ${clips.length - failed - gone} thumbnails${failed > 0 ? `; ${failed} failed` : ''}`,
    );
    return failed > 0 ? 1 : 0;
  } catch (error) {
    logger.error(messageOf(error));
    return 1;
  } finally {
    await rm(dir, { recursive: true, force: true });
    await app.close();
  }
}

function parse() {
  return parseArgs({
    options: {
      'dry-run': { type: 'boolean', default: false },
      limit: { type: 'string' },
      'no-hwaccel': { type: 'boolean', default: false },
    },
    strict: true,
  });
}

void main().then((code) => {
  // Postgres's pool can keep the process alive after close.
  setTimeout(() => process.exit(code), EXIT_GRACE_MS);
});
