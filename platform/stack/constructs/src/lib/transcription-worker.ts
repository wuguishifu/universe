import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Garage, Redis, SchemaEnv, Service, Stack } from '@libs/stack';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../../../transcription/worker/src/config/environment';

/** Where `tools/scripts/transcription/setup-whisper.sh` installs whisper-cli and its models. */
const WHISPER_CLI = 'bin/whisper-cli';
const WHISPER_MODELS_DIR = 'bin';
/** The smallest English model the script downloads: plenty for seeded clips, and fast. */
const WHISPER_MODEL = 'base.en';

export interface TranscriptionWorkerDeps {
  /** Must be the Redis of every app that queues transcription jobs: flows only work within one. */
  redis: Redis;
  /** Where it reads the audio from. */
  s3: Garage;
}

/** transcription-worker, with the whisper-cli and model `setup-whisper.sh` installs into `bin/`. */
export function transcriptionWorker(
  s: Stack,
  { redis, s3 }: TranscriptionWorkerDeps,
): Service {
  const model = join(WHISPER_MODELS_DIR, `ggml-${WHISPER_MODEL}.bin`);
  const missing = [WHISPER_CLI, model].filter(
    (path) => !existsSync(join(s.workspaceRoot, path)),
  );
  if (missing.length > 0) {
    throw new Error(
      `transcription-worker: ${missing.join(' and ')} not found; run tools/scripts/transcription/setup-whisper.sh ${WHISPER_MODEL}`,
    );
  }

  return s.serve('transcription-worker', {
    ready: { log: /Transcription worker running/ },
    env: (): SchemaEnv<typeof environmentSchema> => ({
      ...redis.env(),
      ...s3.env(),
      WHISPER_CLI_PATH: WHISPER_CLI,
      WHISPER_MODELS_DIR,
      WHISPER_MODELS: WHISPER_MODEL,
    }),
  });
}
