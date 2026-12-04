"""Embeds text, and images with an image model, on MLX, for embeddings-worker.

Runs until stdin closes, so the model is loaded once rather than per request. Requests arrive on
stdin and responses go out on another file descriptor (3 by default), one JSON object per line, so
anything a library prints to stdout can't corrupt them.

The model's config.json picks how it runs: Qwen3-Embedding (`qwen3`) embeds text; Qwen3-VL-Embedding
(`qwen3_vl`, needs the `vision` extra) embeds text and images into one space.

Once the model is loaded and warmed up it sends {"type": "ready", "dimensions", "inputTypes"}.
Then, per request {"id", "inputs": [{"type": "text", "content"} | {"type": "image", "path"}],
"instruction"?: str, "dimensions"?: int}, it answers with either {"type": "result", "id",
"embeddings": [...]} in input order, each {"vector", "tokens", "truncated"} (vector base64
little-endian float32, L2-normalized) or {"error": {"code", "message"}} for an input that can't be
embedded (an image that won't decode, `decode_failed`, or has too many pixels, `too_large`), or {"type": "error", "id", "message"} when the whole
request failed.
"""

import os

# Before anything Hugging Face is imported: the model is loaded from a local directory only.
os.environ.setdefault("HF_HUB_OFFLINE", "1")

import argparse
import json
import sys
import traceback
from pathlib import Path

IMAGE_MODEL_TYPES = {"qwen3_vl"}
TEXT_MODEL_TYPES = {"qwen3"}


def main() -> None:
    parser = argparse.ArgumentParser(prog="embedder", description=__doc__.splitlines()[0])
    parser.add_argument(
        "--model-dir", required=True, type=Path, help="a local copy of an MLX Qwen3-Embedding or Qwen3-VL-Embedding model"
    )
    parser.add_argument("--max-tokens", type=int, default=8192, help="longer inputs are truncated to this many tokens")
    parser.add_argument(
        "--batch-tokens",
        type=int,
        default=8192,
        help="text models: most tokens in one forward pass once padded; more is faster up to a point, but holds more memory",
    )
    parser.add_argument(
        "--image-max-pixels",
        type=int,
        default=512 * 32 * 32,
        help="image models: larger images are scaled down to about this many pixels (32x32 per visual token)",
    )
    parser.add_argument(
        "--memory-limit-mb",
        type=int,
        help="a guideline for MLX's memory use: past it, MLX frees its cache before allocating more",
    )
    parser.add_argument("--output-fd", type=int, default=3, help="file descriptor responses are written to")
    args = parser.parse_args()

    import mlx.core as mx

    from .model import Embedder, encode_vector

    output = os.fdopen(args.output_fd, "w", encoding="utf-8")

    def send(message: dict) -> None:
        output.write(json.dumps(message) + "\n")
        output.flush()

    if args.memory_limit_mb is not None:
        mx.set_memory_limit(args.memory_limit_mb * 1024**2)

    model_type = json.loads((args.model_dir / "config.json").read_text()).get("model_type")
    if model_type in IMAGE_MODEL_TYPES:
        from .vision import ImageInput, ImageInputError, TextInput, VisionEmbedder

        embedder = VisionEmbedder(args.model_dir, max_tokens=args.max_tokens, image_max_pixels=args.image_max_pixels)

        def embed(request: dict) -> list[dict]:
            inputs = [
                ImageInput(Path(item["path"])) if item["type"] == "image" else TextInput(item["content"])
                for item in request["inputs"]
            ]
            results = embedder.embed(inputs, instruction=request.get("instruction"), dimensions=request.get("dimensions"))
            return [
                {"error": {"code": r.code, "message": str(r)}}
                if isinstance(r, ImageInputError)
                else {"vector": encode_vector(r.vector), "tokens": r.tokens, "truncated": r.truncated}
                for r in results
            ]
    elif model_type in TEXT_MODEL_TYPES:
        embedder = Embedder(args.model_dir, max_tokens=args.max_tokens, batch_tokens=args.batch_tokens)
        # The first forward pass compiles Metal kernels; do it before saying we're ready.
        embedder.embed(["warm-up"])

        def embed(request: dict) -> list[dict]:
            if any(item["type"] != "text" for item in request["inputs"]):
                raise ValueError("This is a text model; it can't embed images")
            embeddings = embedder.embed(
                [item["content"] for item in request["inputs"]],
                instruction=request.get("instruction"),
                dimensions=request.get("dimensions"),
            )
            return [{"vector": encode_vector(e.vector), "tokens": e.tokens, "truncated": e.truncated} for e in embeddings]
    else:
        raise SystemExit(f"embedder: unsupported model type {model_type!r} in {args.model_dir / 'config.json'}")

    send({"type": "ready", "dimensions": embedder.dimensions, "inputTypes": list(embedder.input_types)})

    for line in sys.stdin:
        if not line.strip():
            continue
        request_id = None
        try:
            request = json.loads(line)
            request_id = request["id"]
            send({"type": "result", "id": request_id, "embeddings": embed(request)})
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            send({"type": "error", "id": request_id, "message": f"{type(error).__name__}: {error}"})
