#!/bin/sh
# Installs the embedder (platform/embeddings/embedder) and a model into bin/, for running the
# embeddings worker locally. bin/ is gitignored. MLX needs Apple Silicon.
#
# Usage: tools/scripts/embeddings/setup-embedder.sh [text|image]
#
# `text` (the default) sets up the text role's model; `image` sets up the image role's
# (Qwen3-VL-Embedding, about 4.3GB) in its own venv, with the embedder's `vision` extra.
#
# Needs uv (`brew install uv`), which brings its own Python, so the system's Python doesn't matter.
# The embedder is installed editable, so changes to its source apply without re-running this. Re-run
# it when its dependencies (uv.lock) change. The model is skipped once it's at REVISION.
set -eu

ROLE=${1:-text}
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
BIN="$ROOT/bin"

# Pinned model commits. EMBEDDING_MODEL names them, so change both together.
case "$ROLE" in
  text)
    VENV="$BIN/embedder-venv"
    EXTRA=""
    MODEL=mlx-community/Qwen3-Embedding-0.6B-8bit
    MODEL_DIR="$BIN/qwen3-embedding-0.6b-8bit"
    REVISION=407ad2329cd30702720aafe83f74a1ba30fdfbca
    NAME=Qwen3-Embedding-0.6B-8bit
    # Only what the embedder reads: the weights, their config and the tokenizer.
    FILES="config.json model.safetensors tokenizer.json"
    ;;
  image)
    VENV="$BIN/embedder-vision-venv"
    EXTRA="--extra vision"
    MODEL=Qwen/Qwen3-VL-Embedding-2B
    MODEL_DIR="$BIN/qwen3-vl-embedding-2b"
    REVISION=9f2f7e710d6d81056aa5c0a4f04764fec6bb7bda
    NAME=Qwen3-VL-Embedding-2B
    # The weights and config, the tokenizer, and the image processor's config and chat template
    # (which the processor needs to lay out a request).
    FILES="config.json model.safetensors tokenizer.json tokenizer_config.json preprocessor_config.json chat_template.jinja"
    ;;
  *)
    echo "Usage: $0 [text|image]"
    exit 1
    ;;
esac

if ! command -v uv > /dev/null; then
  echo "uv is required (brew install uv)"
  exit 1
fi

mkdir -p "$BIN"

echo "Installing the embedder into $VENV"
# shellcheck disable=SC2086 # EXTRA is empty or one flag and its value
UV_PROJECT_ENVIRONMENT="$VENV" uv sync --project "$ROOT/platform/embeddings/embedder" \
  --frozen --no-dev $EXTRA --compile-bytecode --quiet

if [ "$(cat "$MODEL_DIR/.revision" 2> /dev/null)" = "$REVISION" ]; then
  echo "$MODEL_DIR is already at $REVISION"
else
  echo "Downloading $MODEL"
  # Download to a temporary name so an interrupted download never looks like a model.
  rm -rf "$MODEL_DIR.partial"
  # shellcheck disable=SC2086 # FILES is a list of file names
  "$VENV/bin/hf" download "$MODEL" $FILES \
    --revision "$REVISION" --local-dir "$MODEL_DIR.partial" --quiet > /dev/null
  echo "$REVISION" > "$MODEL_DIR.partial/.revision"
  rm -rf "$MODEL_DIR"
  mv "$MODEL_DIR.partial" "$MODEL_DIR"
fi

cat << EOF

Done. Point the embeddings worker at these in its .env:
  EMBEDDINGS_ROLE=$ROLE
  EMBEDDER_PATH=bin/$(basename "$VENV")/bin/embedder
  EMBEDDING_MODEL_DIR=bin/$(basename "$MODEL_DIR")
  EMBEDDING_MODEL=$NAME@$(echo "$REVISION" | cut -c1-7)
EOF
if [ "$ROLE" = image ]; then
  echo "  S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE: read access to the images"
fi
