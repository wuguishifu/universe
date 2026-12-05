"""Checks the MLX image embedder against Qwen's own PyTorch implementation of Qwen3-VL-Embedding.

The image path has more places to drift than text: mlx-vlm's port of the vision tower, the image
processor's resizing, bfloat16, and the workarounds in vision.py (clearing cached position ids,
setting the processor's size). Run this after changing the model or bumping mlx, mlx-embeddings,
mlx-vlm or transformers:

    uv run --extra vision --group parity python -m embedder.parity_vision \\
        --model-dir <model dir> --images <dir of images>

Use a dozen or so real images of the kind being indexed (screenshots, photos, memes); they're read,
never written. The reference runs the `scripts/qwen3_vl_embedding.py` that ships in the model's
Hugging Face repo, at the pinned revision below, in float32 on the CPU. That file is Python from the
model repo, so read it before the first run. Exits non-zero if any check fails.
"""

import os

# The embedder package turns Hugging Face's offline mode on; the reference is downloaded.
os.environ["HF_HUB_OFFLINE"] = "0"

import argparse
import importlib.util
import sys
from pathlib import Path

import numpy as np

from .vision import ImageInput, ImageInputError, TextInput, VisionEmbedder

REFERENCE_MODEL = "Qwen/Qwen3-VL-Embedding-2B"
# Pinned so a re-run compares against the same weights and the same reference code.
REFERENCE_REVISION = "9f2f7e710d6d81056aa5c0a4f04764fec6bb7bda"

INSTRUCTION = "Retrieve images that match the description"
QUERIES = ["a computer", "minecraft gameplay", "a screenshot of code", "a cat", "a meme"]
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

# bfloat16 on MLX against float32 on PyTorch: dense screenshots drift the most (0.995 when this
# was set up), so this leaves a little room without letting a real bug through.
MIN_COSINE = 0.99


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m embedder.parity_vision", description=__doc__.splitlines()[0])
    parser.add_argument("--model-dir", required=True, type=Path, help="the model the embedder runs")
    parser.add_argument("--images", required=True, type=Path, help="a directory of images to compare on")
    parser.add_argument("--image-max-pixels", type=int, default=512 * 32 * 32, help="as the worker runs it")
    parser.add_argument("--limit", type=int, default=12, help="most images to compare")
    args = parser.parse_args()

    paths = sorted(p for p in args.images.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES)[: args.limit]
    if not paths:
        raise SystemExit(f"No images in {args.images}")

    failures: list[str] = []
    embedder = VisionEmbedder(args.model_dir, max_tokens=8192, image_max_pixels=args.image_max_pixels)
    # An image the embedder can't read is a failed check, not something to compare.
    ours_by_path = dict(zip(paths, embedder.embed([ImageInput(p) for p in paths])))
    for path, result in ours_by_path.items():
        if isinstance(result, ImageInputError):
            failures.append(f"{path.name}: {result.code}: {result}")
    paths = [p for p in paths if not isinstance(ours_by_path[p], ImageInputError)]
    if not paths:
        print("FAILED:\n  " + "\n  ".join(failures))
        sys.exit(1)
    ours_images = np.stack([ours_by_path[p].vector for p in paths])
    ours_queries = np.stack([e.vector for e in embedder.embed([TextInput(q) for q in QUERIES], instruction=INSTRUCTION)])
    del embedder

    import torch
    from huggingface_hub import snapshot_download

    repo = Path(snapshot_download(REFERENCE_MODEL, revision=REFERENCE_REVISION))
    spec = importlib.util.spec_from_file_location("qwen3_vl_embedding", repo / "scripts" / "qwen3_vl_embedding.py")
    assert spec and spec.loader
    reference_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reference_module)
    reference = reference_module.Qwen3VLEmbedder(str(repo), max_pixels=args.image_max_pixels, dtype=torch.float32)

    def theirs(items: list[dict]) -> np.ndarray:
        vectors = np.stack([reference.process([item]).float().cpu().numpy()[0] for item in items])
        return vectors / np.linalg.norm(vectors, axis=1, keepdims=True)

    ref_images = theirs([{"image": str(p)} for p in paths])
    ref_queries = theirs([{"text": q, "instruction": INSTRUCTION} for q in QUERIES])

    print(f"Cosine with {REFERENCE_MODEL}@{REFERENCE_REVISION[:7]} (want ≥ {MIN_COSINE}):")
    labels = [p.name for p in paths] + [repr(q) for q in QUERIES]
    for label, a, b in zip(labels, np.vstack([ours_images, ours_queries]), np.vstack([ref_images, ref_queries])):
        # Checked as `not >=`, which NaN fails too.
        cosine = float(a @ b)
        print(f"  {cosine:.5f}  {label}")
        if not cosine >= MIN_COSINE:
            failures.append(f"cosine {cosine:.5f} for {label}")

    print("Top image per query (ours / reference):")
    for query, ours_scores, ref_scores in zip(QUERIES, ours_queries @ ours_images.T, ref_queries @ ref_images.T):
        ours_top, ref_top = int(ours_scores.argmax()), int(ref_scores.argmax())
        print(f"  {ours_top:2d} / {ref_top:2d}  {query!r}")
        if ours_top != ref_top:
            failures.append(f"{query!r} ranks image {ours_top} first; the reference ranks {ref_top}")

    if failures:
        print("\nFAILED:\n  " + "\n  ".join(failures))
        sys.exit(1)
    print("\nAll checks passed.")


if __name__ == "__main__":
    main()
