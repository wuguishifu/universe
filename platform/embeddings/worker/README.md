# embeddings-worker

Turns text and images into vectors for semantic search, on MLX. It only embeds: each project that
searches stores and queries its own vectors. Other apps use it through
[`@platform/embeddings-client-nest`](../client-nest).

Each deployment runs one model, for one role (`EMBEDDINGS_ROLE`):

- `text`: Qwen3-Embedding (0.6B, 8-bit), taking jobs from `embeddings-queue`.
- `image`: Qwen3-VL-Embedding (2B, bfloat16), which puts images and text in one space, taking jobs
  from `embeddings-image-queue`. It embeds images, and the text queries that search them.

## How it works

```
app ──(BullMQ, Redis)──▶ embeddings-queue ───────▶ worker (text)  ──(stdin / fd 3, JSON lines)──▶ embedder (Python, MLX)
                     └─▶ embeddings-image-queue ─▶ worker (image) ──(stdin / fd 3, JSON lines)──▶ embedder (vision extra)
                                                      ▲
                                                      └── reads images from S3 into a per-job dir
```

- Jobs carry up to 128 inputs (`MAX_EMBEDDING_INPUTS`), each `{ type: 'text' }` or
  `{ type: 'image', content: { bucket, key } }`. Indexing jobs are added through flows with a
  priority; queries from `embed()` have none, so BullMQ takes them first.
- The worker runs one job at a time, so a query waits at most for the job in progress. An image
  takes about half a second, so image indexing jobs should stay small.
- The [embedder](../embedder) is a uv project the worker keeps running as a child process, so the
  model is loaded once. It picks how to run from the model's `config.json`, and says what it can
  embed when it's ready. The worker refuses to start if that doesn't match its role, since an image
  model in the text role would answer text queries in the wrong space. Jobs aren't taken until the
  model has loaded and warmed up, and a broken install fails the boot. If it crashes or stops
  answering, the job in progress fails (and is retried) and the embedder is restarted with backoff
  while the remaining jobs wait.
- Text models sort inputs by length and run them in padded batches of up to
  `EMBEDDING_BATCH_TOKENS`. The image model embeds one input at a time: images' grids differ in
  size, so batching them is mostly padding. Vectors are pooled from the last token, L2-normalized
  in float32, and returned as base64 little-endian float32.
- An image that's missing (`not_found`), over `EMBEDDING_IMAGE_MAX_BYTES` (`too_large`) or that
  won't decode (`decode_failed`) fails on its own: its place in the result holds
  `{ error: { code, message } }`, and the job's other inputs are still embedded. Anything that
  might work on a retry (S3 unreachable, the embedder crashing) fails the whole job.
- Images are scaled to about `EMBEDDING_IMAGE_MAX_PIXELS` (1024 per visual token), with
  transparency laid over white and only the first frame of an animation, as Qwen's reference does.
  The size changes the vectors, so the image worker reports it as part of `model`
  (`Qwen3-VL-Embedding-2B@9f2f7e7#px524288`).
- A request's `instruction` is wrapped in the model's query template; documents are embedded
  without one. `dimensions` keeps a renormalized prefix of the vector.
- MLX needs Apple Silicon, so the worker runs natively, from the release bundle the
  [Dockerfile](./Dockerfile) builds, with the embedder installed beside it.

## Environment

| Variable                     | What it is                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REDIS_URL`                  | Redis for the queue (from `environment-config.json`'s `secretsPaths`)                                                                                     |
| `EMBEDDINGS_ROLE`            | `text` (default) or `image`: the queue it takes jobs from, and what its model must embed                                                                  |
| `EMBEDDER_PATH`              | The `embedder` command in the embedder's venv (installed with `--extra vision` for the image role)                                                        |
| `EMBEDDING_MODEL_DIR`        | A local copy of the model (see `setup-embedder.sh` for the files each needs)                                                                              |
| `EMBEDDING_MODEL`            | The name and version results report, e.g. `Qwen3-Embedding-0.6B-8bit@407ad23`. Change it whenever the model files change.                                 |
| `EMBEDDING_MAX_TOKENS`       | Inputs are truncated to this many tokens (default 8192); truncated ones are flagged                                                                       |
| `EMBEDDING_BATCH_TOKENS`     | Text models: most tokens in one forward pass once padded (default 8192)                                                                                   |
| `EMBEDDER_MEMORY_LIMIT_MB`   | Optional guideline for MLX's memory use: past it, MLX frees its cache before allocating more                                                              |
| `EMBEDDING_IMAGE_MAX_PIXELS` | Image role: images are scaled down to about this many pixels (default 524288). Part of `model`.                                                           |
| `EMBEDDING_IMAGE_MAX_BYTES`  | Image role: bigger objects fail as `too_large` (default 20MB)                                                                                             |
| `EMBEDDING_IMAGE_WORK_DIR`   | Image role: where each job downloads its images (default the OS temp dir); deleted when the job ends                                                      |
| `S3_*`                       | Image role: `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, from `secretsPaths`; read access to the images |

[`tools/scripts/embeddings/setup-embedder.sh`](../../../tools/scripts/embeddings/setup-embedder.sh)
`[text|image]` installs the embedder and the pinned model into `bin/` and prints the values to use
locally.

## Commands

```sh
tools/scripts/embeddings/setup-embedder.sh          # or: setup-embedder.sh image
nx serve embeddings-worker
nx test embeddings-worker

# with a text worker running: embeds a few messages and a query, and prints the ranking
node tools/scripts/embeddings/smoke-test.mjs "who wants to play games later"
# with an image worker running: embeds S3 images and ranks them against a query
node tools/scripts/embeddings/smoke-test.mjs --images <bucket> <key>... --query "a cat"
```

After changing a model or bumping `mlx`, `mlx-embeddings`, `mlx-vlm`, `transformers` or
`tokenizers`, check the embedder still matches the reference implementation (downloaded on first
run):

```sh
cd platform/embeddings/embedder
uv run --group parity python -m embedder.parity --model-dir ../../../bin/qwen3-embedding-0.6b-8bit
# images: runs the reference code shipped in the model's Hugging Face repo, so read it first
uv run --extra vision --group parity python -m embedder.parity_vision \
  --model-dir ../../../bin/qwen3-vl-embedding-2b --images <dir of a dozen images>
```
