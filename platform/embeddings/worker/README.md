# embeddings-worker

Turns text into vectors for semantic search, with Qwen3-Embedding (0.6B, 8-bit) on MLX. It only
embeds: each project that searches stores and queries its own vectors. Other apps use it through
[`@platform/embeddings-client-nest`](../client-nest).

## How it works

```
app ──(BullMQ, Redis)──▶ embeddings-queue ──▶ worker ──(stdin / fd 3, JSON lines)──▶ embedder (Python, MLX)
```

- Jobs carry up to 128 inputs (`MAX_EMBEDDING_INPUTS`). Indexing jobs are added through flows with a
  priority; queries from `embed()` have none, so BullMQ takes them first.
- The worker runs one job at a time, so a query waits at most for the job in progress.
- The [embedder](../embedder) is a uv project the worker keeps running as a child process, so the
  model is loaded once. Jobs aren't taken until it has loaded and warmed up, and a broken install
  fails the boot. If it crashes or stops answering, the job in progress fails (and is retried) and
  the embedder is restarted with backoff while the remaining jobs wait.
- Inputs are sorted by length and run in padded batches of up to `EMBEDDING_BATCH_TOKENS`. Vectors
  are pooled from the last token, L2-normalized, and returned as base64 little-endian float32.
- A request's `instruction` is wrapped in the model's query template
  (`Instruct: …\nQuery:…`); documents are embedded without one. `dimensions` keeps a renormalized
  prefix of the vector.
- MLX needs Apple Silicon, so the worker runs natively, from the release bundle the
  [Dockerfile](./Dockerfile) builds, with the embedder installed beside it.

## Environment

| Variable                 | What it is                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `REDIS_URL`              | Redis for the queue (from `environment-config.json`'s `secretsPaths`)                                                     |
| `EMBEDDER_PATH`          | The `embedder` command in the embedder's venv                                                                             |
| `EMBEDDING_MODEL_DIR`    | A local copy of `mlx-community/Qwen3-Embedding-0.6B-8bit` (`config.json`, `model.safetensors`, `tokenizer.json`)          |
| `EMBEDDING_MODEL`        | The name and version results report, e.g. `Qwen3-Embedding-0.6B-8bit@407ad23`. Change it whenever the model files change. |
| `EMBEDDING_MAX_TOKENS`   | Inputs are truncated to this many tokens (default 8192); truncated ones are flagged                                       |
| `EMBEDDING_BATCH_TOKENS` | Most tokens in one forward pass once padded (default 8192)                                                                |

[`tools/scripts/embeddings/setup-embedder.sh`](../../../tools/scripts/embeddings/setup-embedder.sh)
installs the embedder and the pinned model into `bin/` and prints the values to use locally.

## Commands

```sh
tools/scripts/embeddings/setup-embedder.sh
nx serve embeddings-worker
nx test embeddings-worker

# with the worker running: embeds a few messages and a query, and prints the ranking
node tools/scripts/embeddings/smoke-test.mjs "who wants to play games later"
```

After changing the model or bumping `mlx`, `mlx-embeddings` or `tokenizers`, check the embedder
still matches the unquantized reference model (it downloads it on first run):

```sh
cd platform/embeddings/embedder
uv run --group parity python -m embedder.parity --model-dir ../../../bin/qwen3-embedding-0.6b-8bit
```
