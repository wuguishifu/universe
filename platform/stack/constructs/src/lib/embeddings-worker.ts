import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Garage, Redis, SchemaEnv, Service, Stack } from '@libs/stack';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../../../embeddings/worker/src/config/environment';

export type EmbeddingsRole = 'text' | 'image';

/**
 * Where `tools/scripts/embeddings/setup-embedder.sh [text|image]` installs each role's embedder and
 * model, relative to the workspace root, and the name it says to report them as.
 */
const ROLES = {
  text: {
    embedder: 'bin/embedder-venv/bin/embedder',
    modelDir: 'bin/qwen3-embedding-0.6b-8bit',
    model: 'Qwen3-Embedding-0.6B-8bit@407ad23',
    // what the worker reports: the model as it's set
    reports: (model: string) => model,
  },
  image: {
    embedder: 'bin/embedder-vision-venv/bin/embedder',
    modelDir: 'bin/qwen3-vl-embedding-2b',
    model: 'Qwen3-VL-Embedding-2B@9f2f7e7',
    // the worker adds the image size, which changes the vectors (its default, 512 * 1024)
    reports: (model: string) => `${model}#px524288`,
  },
} satisfies Record<EmbeddingsRole, unknown>;

export interface EmbeddingsWorkerDeps {
  /** Must be the Redis of every app that embeds: they queue jobs on it. */
  redis: Redis;
  /** The image role reads images from it. */
  s3: Garage;
  role: EmbeddingsRole;
}

export interface EmbeddingsWorker {
  service: Service;
  /** The model as the worker reports it, which apps tag their vectors with (`EMBEDDING_MODEL`). */
  model: string;
}

/**
 * embeddings-worker for one role, running the model `setup-embedder.sh` installed into `bin/`. Its
 * readiness waits for the model to load, so an app's first query doesn't time out.
 *
 * A stack can run both roles. nx won't run the same task twice at once, so the image role runs
 * `serve`'s `image` configuration, which doesn't watch: both would rebuild the same output.
 */
export function embeddingsWorker(
  s: Stack,
  { redis, s3, role }: EmbeddingsWorkerDeps,
): EmbeddingsWorker {
  const { embedder, modelDir, model, reports } = ROLES[role];
  const missing = [embedder, modelDir].filter(
    (path) => !existsSync(join(s.workspaceRoot, path)),
  );
  if (missing.length > 0) {
    throw new Error(
      `embeddings-worker (${role}): ${missing.join(' and ')} not found; run tools/scripts/embeddings/setup-embedder.sh ${role}`,
    );
  }

  const service = s.serve('embeddings-worker', {
    name: `embeddings-${role}`,
    ready: { log: /Loaded .* for the \w+ role/ },
    configuration: role === 'image' ? 'image' : undefined,
    env: (): SchemaEnv<typeof environmentSchema> => ({
      ...redis.env(),
      ...s3.env(),
      EMBEDDINGS_ROLE: role,
      EMBEDDER_PATH: embedder,
      EMBEDDING_MODEL_DIR: modelDir,
      EMBEDDING_MODEL: model,
    }),
  });
  return { service, model: reports(model) };
}
