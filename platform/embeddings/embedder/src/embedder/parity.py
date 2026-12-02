"""Checks the MLX embedder against the unquantized reference model on PyTorch.

Quantizing to 8 bits, running in float16 and our own padding and pooling are all places where
vectors could quietly drift from what the model was trained to produce. Run this after changing the
model or bumping mlx, mlx-embeddings or tokenizers:

    uv run --group parity python -m embedder.parity --model-dir <MLX model dir>

It downloads the reference model from Hugging Face on first run, and exits non-zero if any check fails.
"""

import os

# The embedder package turns Hugging Face's offline mode on; the reference model is downloaded.
os.environ["HF_HUB_OFFLINE"] = "0"

import argparse
import sys
from pathlib import Path

import numpy as np

from .model import Embedder

REFERENCE_MODEL = "Qwen/Qwen3-Embedding-0.6B"
# Pinned so a re-run compares against the same weights.
REFERENCE_REVISION = "97b0c614be4d77ee51c0cef4e5f07c00f9eb65b3"

INSTRUCTION = "Given a search query, retrieve Discord messages relevant to it"

DOCUMENTS = [
    "anyone up for ranked tonight? need a 5th",
    "lmao that clutch was insane 😂",
    "the server will be down for maintenance from 2-4am EST",
    "I finally finished the sourdough, crust came out perfect",
    "does anyone know why my docker build keeps failing on pnpm install?",
    "ok",
    "Reminder: rent is due on the 1st, venmo me if you haven't",
    "```ts\nconst x = await fetch(url);\n```\nthis returns undefined for some reason",
    "我们明天去吃火锅吧",
    "new patch nerfed my main again, I'm done with this game",
    "Can someone pin the link to the tournament bracket?",
    "my cat knocked my coffee onto the keyboard. typing this from my phone",
    "the concert tickets go on sale friday at 10am, set an alarm",
    "brb dinner",
    "Tomorrow's standup is moved to 11 because of the all-hands",
]

QUERIES = [
    "who wants to play games tonight",
    "when is the server maintenance",
    "baking bread",
    "pnpm docker problems",
    "paying rent",
    "hot pot plans",
    "tournament bracket link",
    "spilled a drink on my computer",
]

MIN_COSINE = 0.99
MIN_BATCH_COSINE = 0.999


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m embedder.parity", description=__doc__.splitlines()[0])
    parser.add_argument("--model-dir", required=True, type=Path, help="the MLX model the embedder runs")
    parser.add_argument("--device", default="cpu", help="where the reference runs")
    args = parser.parse_args()

    import torch
    from sentence_transformers import SentenceTransformer

    # In float32, so the reference is as exact as it gets (its own default is bfloat16).
    reference = SentenceTransformer(
        REFERENCE_MODEL,
        revision=REFERENCE_REVISION,
        device=args.device,
        model_kwargs={"dtype": torch.float32},
    )
    embedder = Embedder(args.model_dir, max_tokens=8192, batch_tokens=8192)
    prompt = f"Instruct: {INSTRUCTION}\nQuery:"
    queries = QUERIES

    def ours(texts: list[str], **kwargs) -> np.ndarray:
        return np.stack([e.vector for e in embedder.embed(texts, **kwargs)])

    def theirs(texts: list[str], **kwargs) -> np.ndarray:
        return reference.encode(texts, normalize_embeddings=True, convert_to_numpy=True, **kwargs).astype(np.float32)

    ours_docs, ours_queries = ours(DOCUMENTS), ours(queries, instruction=INSTRUCTION)
    ref_docs, ref_queries = theirs(DOCUMENTS), theirs(queries, prompt=prompt)
    failures: list[str] = []
    # Every threshold below is checked as `not score >= threshold`, which NaN fails too.

    def check_finite(label: str, vectors: np.ndarray) -> None:
        if not np.isfinite(vectors).all():
            failures.append(f"{label} has non-finite values")

    for label, vectors in [("our documents", ours_docs), ("our queries", ours_queries), ("the reference", ref_docs)]:
        check_finite(label, vectors)

    print(f"Cosine with {REFERENCE_MODEL}@{REFERENCE_REVISION[:7]} (want ≥ {MIN_COSINE}):")
    for text, a, b in zip(DOCUMENTS + queries, np.vstack([ours_docs, ours_queries]), np.vstack([ref_docs, ref_queries])):
        cosine = float(a @ b)
        print(f"  {cosine:.5f}  {text[:60]!r}")
        if not cosine >= MIN_COSINE:
            failures.append(f"cosine {cosine:.5f} for {text[:60]!r}")

    print("Top document per query (ours / reference):")
    for query, ours_scores, ref_scores in zip(QUERIES, ours_queries @ ours_docs.T, ref_queries @ ref_docs.T):
        ours_top, ref_top = int(ours_scores.argmax()), int(ref_scores.argmax())
        print(f"  {ours_top:2d} / {ref_top:2d}  {query!r}")
        if ours_top != ref_top:
            failures.append(f"{query!r} ranks document {ours_top} first; the reference ranks {ref_top}")

    # Padding: an input's vector mustn't depend on what it's batched with.
    alone = np.stack([ours([text])[0] for text in DOCUMENTS])
    check_finite("documents embedded alone", alone)
    worst = float(np.min((alone * ours_docs).sum(axis=1)))
    print(f"Worst cosine between batched and alone: {worst:.5f} (want ≥ {MIN_BATCH_COSINE})")
    if not worst >= MIN_BATCH_COSINE:
        failures.append(f"batched vs alone cosine {worst:.5f}")

    # Matryoshka: a shortened vector should match the reference's renormalized prefix.
    short = ours(DOCUMENTS, dimensions=256)
    check_finite("256-dimension vectors", short)
    ref_short = ref_docs[:, :256] / np.linalg.norm(ref_docs[:, :256], axis=1, keepdims=True)
    worst = float(np.min((short * ref_short).sum(axis=1)))
    print(f"Worst cosine at 256 dimensions: {worst:.5f} (want ≥ {MIN_COSINE})")
    if not worst >= MIN_COSINE:
        failures.append(f"256-dimension cosine {worst:.5f}")

    if failures:
        print("\nFAILED:\n  " + "\n  ".join(failures))
        sys.exit(1)
    print("\nAll checks passed.")


if __name__ == "__main__":
    main()
