"""Qwen3-Embedding on MLX: tokenizing, batching, pooling and normalizing."""

import base64
from dataclasses import dataclass
from pathlib import Path

import mlx.core as mx
import numpy as np
from mlx_embeddings.utils import load_model
from tokenizers import Encoding, Tokenizer

CACHE_LIMIT_BYTES = 512 * 1024**2
"""
Most freed GPU memory MLX keeps for reuse. By default it keeps nearly all of it, and passes of
different lengths leave buffers of different sizes, so the process ends up holding GBs it isn't
using. Short passes fit under this and still reuse their buffers; long ones allocate theirs again,
which is small next to the pass itself.
"""


@dataclass
class Embedding:
    vector: np.ndarray
    """L2-normalized float32."""
    tokens: int
    """Tokens the model read, including the instruction and the end-of-text token."""
    truncated: bool


def format_query(instruction: str, text: str) -> str:
    """Qwen3-Embedding's query template. Documents are embedded as they are, without one."""
    return f"Instruct: {instruction}\nQuery:{text}"


def encode_vector(vector: np.ndarray) -> str:
    """Base64 of the vector as little-endian float32, the wire format the worker passes on."""
    return base64.b64encode(vector.astype("<f4").tobytes()).decode("ascii")


def plan_batches(lengths: list[int], batch_tokens: int) -> list[list[int]]:
    """
    Groups input indices into forward passes, shortest first, so each pass pads its inputs to about
    the same length and holds at most `batch_tokens` tokens once padded. An input longer than that
    gets a pass of its own.
    """
    batches: list[list[int]] = []
    batch: list[int] = []
    for index in sorted(range(len(lengths)), key=lambda i: lengths[i]):
        # Sorted ascending, so this input is the longest in the batch it joins.
        if batch and (len(batch) + 1) * lengths[index] > batch_tokens:
            batches.append(batch)
            batch = []
        batch.append(index)
    if batch:
        batches.append(batch)
    return batches


class Embedder:
    input_types = ("text",)

    def __init__(self, model_dir: Path, max_tokens: int, batch_tokens: int):
        mx.set_cache_limit(CACHE_LIMIT_BYTES)
        self.model = load_model(model_dir)
        mx.eval(self.model.parameters())
        self.tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        # The tokenizer appends <|endoftext|>, the token the model pools from. Truncation keeps it:
        # the tokenizer makes room for it before cutting the text.
        self.tokenizer.enable_truncation(max_length=max_tokens)
        self.tokenizer.no_padding()
        self.pad_id = self.tokenizer.token_to_id("<|endoftext|>")
        self.batch_tokens = batch_tokens
        self.dimensions = self.model.config.hidden_size

    def embed(
        self,
        texts: list[str],
        instruction: str | None = None,
        dimensions: int | None = None,
    ) -> list[Embedding]:
        if dimensions is not None and not 1 <= dimensions <= self.dimensions:
            raise ValueError(f"dimensions must be between 1 and {self.dimensions}")
        if instruction is not None:
            texts = [format_query(instruction, text) for text in texts]

        encodings = self.tokenizer.encode_batch(texts)
        vectors: list[np.ndarray | None] = [None] * len(texts)
        for batch in plan_batches([len(e.ids) for e in encodings], self.batch_tokens):
            for index, vector in zip(batch, self._forward([encodings[i] for i in batch])):
                vectors[index] = vector

        embeddings = []
        for encoding, vector in zip(encodings, vectors):
            assert vector is not None
            if dimensions is not None:
                # Trained Matryoshka-style, so a prefix is a usable smaller embedding once renormalized.
                vector = vector[:dimensions]
            embeddings.append(
                Embedding(
                    vector=vector / np.linalg.norm(vector),
                    tokens=len(encoding.ids),
                    truncated=len(encoding.overflowing) > 0,
                )
            )
        return embeddings

    def _forward(self, encodings: list[Encoding]) -> np.ndarray:
        # Padded on the right: with the causal mask, a real token never attends to padding after it.
        # Left padding would leave the padding's own attention rows fully masked, and the NaNs
        # those produce reach the real tokens.
        length = max(len(e.ids) for e in encodings)
        input_ids = mx.array([e.ids + [self.pad_id] * (length - len(e.ids)) for e in encodings])
        attention_mask = mx.array([[1] * len(e.ids) + [0] * (length - len(e.ids)) for e in encodings])
        hidden = self.model(input_ids, attention_mask=attention_mask).last_hidden_state
        # Pooled from each input's last real token (<|endoftext|>), in float32: the model runs in
        # float16, which is too coarse to normalize in.
        last = mx.array([len(e.ids) - 1 for e in encodings])
        pooled = hidden[mx.arange(len(encodings)), last].astype(mx.float32)
        mx.eval(pooled)
        return np.array(pooled)
