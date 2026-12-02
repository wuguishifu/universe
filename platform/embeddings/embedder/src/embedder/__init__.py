"""Embeds text with Qwen3-Embedding on MLX, for embeddings-worker.

Runs until stdin closes, so the model is loaded once rather than per request. Requests arrive on
stdin and responses go out on another file descriptor (3 by default), one JSON object per line, so
anything a library prints to stdout can't corrupt them.

Once the model is loaded and warmed up it sends {"type": "ready", "dimensions"}. Then, per request
{"id", "inputs": [str], "instruction"?: str, "dimensions"?: int}, it answers with either
{"type": "result", "id", "embeddings": [{"vector", "tokens", "truncated"}]} in input order, each
vector base64 little-endian float32 and L2-normalized, or {"type": "error", "id", "message"}.
"""

import os

# Before anything Hugging Face is imported: the model is loaded from a local directory only.
os.environ.setdefault("HF_HUB_OFFLINE", "1")

import argparse
import json
import sys
import traceback
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(prog="embedder", description=__doc__.splitlines()[0])
    parser.add_argument("--model-dir", required=True, type=Path, help="a local copy of an MLX Qwen3-Embedding model")
    parser.add_argument("--max-tokens", type=int, default=8192, help="longer inputs are truncated to this many tokens")
    parser.add_argument(
        "--batch-tokens",
        type=int,
        default=8192,
        help="most tokens in one forward pass once padded; more is faster up to a point, but holds more memory",
    )
    parser.add_argument("--output-fd", type=int, default=3, help="file descriptor responses are written to")
    args = parser.parse_args()

    from .model import Embedder, encode_vector

    output = os.fdopen(args.output_fd, "w", encoding="utf-8")

    def send(message: dict) -> None:
        output.write(json.dumps(message) + "\n")
        output.flush()

    embedder = Embedder(args.model_dir, max_tokens=args.max_tokens, batch_tokens=args.batch_tokens)
    # The first forward pass compiles Metal kernels; do it before saying we're ready.
    embedder.embed(["warm-up"])
    send({"type": "ready", "dimensions": embedder.dimensions})

    for line in sys.stdin:
        if not line.strip():
            continue
        request_id = None
        try:
            request = json.loads(line)
            request_id = request["id"]
            embeddings = embedder.embed(
                request["inputs"],
                instruction=request.get("instruction"),
                dimensions=request.get("dimensions"),
            )
            send(
                {
                    "type": "result",
                    "id": request_id,
                    "embeddings": [
                        {"vector": encode_vector(e.vector), "tokens": e.tokens, "truncated": e.truncated}
                        for e in embeddings
                    ],
                }
            )
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            send({"type": "error", "id": request_id, "message": f"{type(error).__name__}: {error}"})
