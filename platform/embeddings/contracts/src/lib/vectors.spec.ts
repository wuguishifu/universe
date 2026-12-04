// Run with `nx test platform-embeddings-contracts` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  decodeEmbeddingResult,
  decodeVector,
  encodeVector,
} from './vectors.ts';

describe('decodeVector', () => {
  it('reads little-endian float32', () => {
    // 1.0 and -2.5 as little-endian float32: 00 00 80 3f, 00 00 20 c0.
    const base64 = Buffer.from([0, 0, 0x80, 0x3f, 0, 0, 0x20, 0xc0]).toString(
      'base64',
    );
    assert.deepEqual(Array.from(decodeVector(base64)), [1, -2.5]);
  });

  it('round-trips with encodeVector exactly', () => {
    const vector = Float32Array.from([0.1, -0.2, 0.3, 1e-8, -1]);
    assert.deepEqual(decodeVector(encodeVector(vector)), vector);
  });

  it('reads a vector from a Buffer that shares a pool at an odd offset', () => {
    // Short base64 strings decode into Node's shared pool, so the bytes rarely start 4-aligned.
    for (let i = 0; i < 8; i++) {
      Buffer.from('x'.repeat(i)); // shifts the pool's offset
      assert.deepEqual(
        Array.from(decodeVector(encodeVector([0.5, 2]))),
        [0.5, 2],
      );
    }
  });

  it("rejects bytes that aren't whole float32s", () => {
    assert.throws(
      () => decodeVector(Buffer.from([1, 2, 3]).toString('base64')),
      /whole number of float32s/,
    );
  });
});

describe('decodeEmbeddingResult', () => {
  it('decodes every vector and keeps the rest', () => {
    const result = {
      model: 'model@1',
      dimensions: 2,
      embeddings: [
        { vector: encodeVector([0.6, 0.8]), tokens: 3, truncated: false },
        { vector: encodeVector([1, 0]), tokens: 9, truncated: true },
      ],
      analytics: { waitTimeMs: 1, embedProcessingTimeMs: 2, totalTokens: 12 },
    };
    const decoded = decodeEmbeddingResult(result);
    assert.equal(decoded.model, 'model@1');
    assert.deepEqual(decoded.analytics, result.analytics);
    assert.deepEqual(
      decoded.embeddings.map(({ tokens, truncated }) => ({
        tokens,
        truncated,
      })),
      [
        { tokens: 3, truncated: false },
        { tokens: 9, truncated: true },
      ],
    );
    // float32 can't hold 0.6 exactly, so compare at float32 precision.
    assert.deepEqual(decoded.embeddings[0]?.vector, [
      Math.fround(0.6),
      Math.fround(0.8),
    ]);
    assert.deepEqual(decoded.embeddings[1]?.vector, [1, 0]);
  });
});

describe('decodeEmbeddingResult with failed inputs', () => {
  it('keeps a failed input as it was, in its place', () => {
    const failure = {
      error: { code: 'decode_failed' as const, message: 'not an image' },
    };
    const decoded = decodeEmbeddingResult({
      model: 'model@1#px524288',
      dimensions: 2,
      embeddings: [
        failure,
        { vector: encodeVector([1, 0]), tokens: 4, truncated: false },
      ],
      analytics: { waitTimeMs: 1, embedProcessingTimeMs: 2, totalTokens: 4 },
    });
    assert.deepEqual(decoded.embeddings[0], failure);
    assert.deepEqual(decoded.embeddings[1], {
      vector: [1, 0],
      tokens: 4,
      truncated: false,
    });
  });
});
