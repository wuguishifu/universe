import type { Garage, Redis, SchemaEnv, Service, Stack } from '@libs/stack';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../../../ffmpeg/worker/src/config/environment';

export interface FfmpegWorkerDeps {
  /** Must be the Redis of every app that queues ffmpeg jobs: flows only work within one. */
  redis: Redis;
  s3: Garage;
}

/** ffmpeg-worker, with this machine's ffmpeg: the one on PATH, or FFMPEG_PATH from the root `.env`. */
export function ffmpegWorker(
  s: Stack,
  { redis, s3 }: FfmpegWorkerDeps,
): Service {
  return s.serve('ffmpeg-worker', {
    env: (): SchemaEnv<typeof environmentSchema> => ({
      ...redis.env(),
      ...s3.env(),
    }),
  });
}
