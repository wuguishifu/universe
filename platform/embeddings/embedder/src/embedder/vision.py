"""Qwen3-VL-Embedding on MLX: images and text in one vector space.

Needs the `vision` extra (mlx-vlm, mlx-lm, transformers, pillow), so it's only imported for an
image model.
"""

import unicodedata
from dataclasses import dataclass
from pathlib import Path

import mlx.core as mx
import numpy as np

from .model import CACHE_LIMIT_BYTES, Embedding

PATCH_PIXELS = 32 * 32
"""Pixels per visual token: 16px patches, merged 2x2 before the language model sees them."""
MIN_IMAGE_PIXELS = 4 * PATCH_PIXELS
"""The model's own minimum; smaller images are scaled up to it."""
DEFAULT_INSTRUCTION = "Represent the user's input."
"""What documents (and images) are embedded with, as in Qwen's reference implementation."""


class ImageInputError(Exception):
    """One input can't be embedded, for a reason retrying won't fix. Reported for that input only."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass
class TextInput:
    text: str


@dataclass
class ImageInput:
    path: Path


def with_punctuation(instruction: str) -> str:
    """Qwen's reference ends every instruction in punctuation; the vectors differ without it."""
    instruction = instruction.strip()
    if instruction and not unicodedata.category(instruction[-1]).startswith("P"):
        instruction += "."
    return instruction


def open_image(path: Path):
    """
    The image as RGB, the way Qwen's reference reads it: the first frame of an animation, and
    transparency laid over white (a plain RGB conversion would show whatever color hides under it,
    often black).
    """
    from PIL import Image, UnidentifiedImageError

    try:
        image = Image.open(path)
        image.seek(0)
        image.load()
    except FileNotFoundError:
        # The worker downloads every image before asking, so this is its fault, not the image's:
        # fail the request so it's retried.
        raise
    except Image.DecompressionBombError as error:
        # Pillow refuses images over twice MAX_IMAGE_PIXELS (~179M pixels), which a small file can
        # claim. Not an OSError, so it needs its own case to stay this input's failure.
        raise ImageInputError("too_large", f"Too many pixels to read: {error}") from error
    except (UnidentifiedImageError, OSError, ValueError) as error:
        raise ImageInputError("decode_failed", f"Couldn't read the image: {error}") from error

    if image.mode in ("RGBA", "LA", "PA", "P") or "transparency" in image.info:
        # A fully opaque image comes out of this unchanged.
        image = image.convert("RGBA")
        white = Image.new("RGB", image.size, (255, 255, 255))
        white.paste(image, mask=image.getchannel("A"))
        return white
    return image.convert("RGB")


class VisionEmbedder:
    input_types = ("text", "image")

    def __init__(self, model_dir: Path, max_tokens: int, image_max_pixels: int):
        from mlx_embeddings.utils import load

        mx.set_cache_limit(CACHE_LIMIT_BYTES)
        self.model, self.processor = load(
            str(model_dir),
            tokenizer_config={"embedding_max_length": max_tokens},
        )
        mx.eval(self.model.parameters())
        self.max_tokens = max_tokens
        # The wrapper's own min/max_pixels never reach the image processor: its `size` (pixel
        # counts, despite the names) decides the grid each image is resized to. The grid changes
        # the vector, so this is part of the model's version (the worker reports it with `model`).
        self.processor.image_processor.size = {
            "shortest_edge": MIN_IMAGE_PIXELS,
            "longest_edge": image_max_pixels,
        }
        # The first forward pass of each kind compiles Metal kernels; do both before taking requests.
        from PIL import Image

        self.dimensions = len(self._forward({"text": "warm-up", "instruction": DEFAULT_INSTRUCTION}))
        self._forward({"image": Image.new("RGB", (256, 256), (128, 128, 128)), "instruction": DEFAULT_INSTRUCTION})

    def embed(
        self,
        inputs: list[TextInput | ImageInput],
        instruction: str | None = None,
        dimensions: int | None = None,
    ) -> list[Embedding | ImageInputError]:
        """
        Embeds each input on its own: batching images only gained ~8% (their grids differ in size,
        so a batch is mostly padding), and one at a time keeps a bad image's failure to itself.
        """
        if dimensions is not None and not 1 <= dimensions <= self.dimensions:
            raise ValueError(f"dimensions must be between 1 and {self.dimensions}")
        system = with_punctuation(instruction) if instruction else DEFAULT_INSTRUCTION

        results: list[Embedding | ImageInputError] = []
        for item in inputs:
            if isinstance(item, ImageInput):
                try:
                    image = open_image(item.path)
                    vector, tokens = self._forward_with_tokens({"image": image, "instruction": system})
                except ImageInputError as error:
                    results.append(error)
                    continue
            else:
                vector, tokens = self._forward_with_tokens({"text": item.text, "instruction": system})

            if dimensions is not None:
                # Trained Matryoshka-style, so a prefix is a usable smaller embedding once renormalized.
                vector = vector[:dimensions]
            results.append(
                Embedding(
                    vector=vector / np.linalg.norm(vector),
                    tokens=tokens,
                    # The processor cuts at max_tokens; an input that fills it was (almost surely) cut.
                    truncated=tokens >= self.max_tokens,
                )
            )
        return results

    def _forward(self, item: dict) -> np.ndarray:
        return self._forward_with_tokens(item)[0]

    def _forward_with_tokens(self, item: dict) -> tuple[np.ndarray, int]:
        try:
            inputs = self.processor.prepare_embedding_inputs([item])
        except ValueError as error:
            if "image" not in item:
                raise
            # e.g. an aspect ratio the resizer refuses (over 200:1).
            raise ImageInputError("decode_failed", f"Couldn't prepare the image: {error}") from error

        # mlx-embeddings keeps the last call's M-RoPE position ids on the language model and reuses
        # them for an input without pixels (it only clears them when there are some), so a text
        # query after an image would get the image's positions.
        language_model = self.model.language_model
        language_model._rope_deltas = None
        language_model._position_ids = None

        output = self.model(**inputs)
        # Pooled from the last token, normalized here in float32: the model runs in bfloat16, and
        # its own normalized output is only unit length to bfloat16 precision.
        pooled = output.pooler_output[0].astype(mx.float32)
        mx.eval(pooled)
        tokens = int(inputs["attention_mask"].sum().item())
        return np.array(pooled), tokens
