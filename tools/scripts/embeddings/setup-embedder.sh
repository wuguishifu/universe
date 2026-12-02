#!/bin/sh
# Installs the embedder (platform/embeddings/embedder) and its model into bin/, for running the
# embeddings worker locally. bin/ is gitignored. MLX needs Apple Silicon.
#
# Usage: tools/scripts/embeddings/setup-embedder.sh
#
# Needs uv (`brew install uv`), which brings its own Python, so the system's Python doesn't matter.
# The embedder is installed editable, so changes to its source apply without re-running this. Re-run
# it when its dependencies (uv.lock) change. The model is skipped once it's at REVISION.
set -eu

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
BIN="$ROOT/bin"
VENV="$BIN/embedder-venv"
MODEL=mlx-community/Qwen3-Embedding-0.6B-8bit
MODEL_DIR="$BIN/qwen3-embedding-0.6b-8bit"
# Pinned model commit. EMBEDDING_MODEL names it, so change both together.
REVISION=407ad2329cd30702720aafe83f74a1ba30fdfbca

if ! command -v uv > /dev/null; then
  echo "uv is required (brew install uv)"
  exit 1
fi

mkdir -p "$BIN"

echo "Installing the embedder into $VENV"
UV_PROJECT_ENVIRONMENT="$VENV" uv sync --project "$ROOT/platform/embeddings/embedder" \
  --frozen --no-dev --compile-bytecode --quiet

if [ "$(cat "$MODEL_DIR/.revision" 2> /dev/null)" = "$REVISION" ]; then
  echo "$MODEL_DIR is already at $REVISION"
else
  echo "Downloading $MODEL"
  # Download to a temporary name so an interrupted download never looks like a model.
  rm -rf "$MODEL_DIR.partial"
  # Only what the embedder reads: the weights, their config and the tokenizer.
  "$VENV/bin/hf" download "$MODEL" config.json model.safetensors tokenizer.json \
    --revision "$REVISION" --local-dir "$MODEL_DIR.partial" --quiet > /dev/null
  echo "$REVISION" > "$MODEL_DIR.partial/.revision"
  rm -rf "$MODEL_DIR"
  mv "$MODEL_DIR.partial" "$MODEL_DIR"
fi

cat << EOF

Done. Point the embeddings worker at these in its .env:
  EMBEDDER_PATH=bin/embedder-venv/bin/embedder
  EMBEDDING_MODEL_DIR=bin/qwen3-embedding-0.6b-8bit
  EMBEDDING_MODEL=Qwen3-Embedding-0.6B-8bit@$(echo "$REVISION" | cut -c1-7)
EOF
