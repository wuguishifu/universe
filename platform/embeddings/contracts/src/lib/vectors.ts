// Only type imports, so scripts and specs can import this file directly (Node strips the types).
import type { Embedding, EmbeddingFailure, EmbeddingResult } from './embedding';

/** An embedding with its vector decoded. */
export type DecodedEmbedding = Omit<Embedding, 'vector'> & { vector: number[] };
/** An embedding result with every vector decoded; inputs that failed are left as they were. */
export type DecodedEmbeddingResult = Omit<EmbeddingResult, 'embeddings'> & {
  embeddings: (DecodedEmbedding | EmbeddingFailure)[];
};

/** Reads a vector from the base64 little-endian float32 the worker returns. */
export function decodeVector(base64: string): Float32Array {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.byteLength % 4 !== 0) {
    throw new Error(
      `A vector of ${bytes.byteLength} bytes isn't a whole number of float32s`,
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vector = new Float32Array(bytes.byteLength / 4);
  for (let i = 0; i < vector.length; i++) {
    vector[i] = view.getFloat32(i * 4, true);
  }
  return vector;
}

/** The inverse of `decodeVector`. */
export function encodeVector(vector: ArrayLike<number>): string {
  const bytes = Buffer.alloc(vector.length * 4);
  for (let i = 0; i < vector.length; i++) {
    bytes.writeFloatLE(vector[i] ?? 0, i * 4);
  }
  return bytes.toString('base64');
}

/** Decodes every vector in a result to a plain array, e.g. to store with pgvector. */
export function decodeEmbeddingResult(
  result: EmbeddingResult,
): DecodedEmbeddingResult {
  return {
    ...result,
    embeddings: result.embeddings.map((embedding) =>
      'error' in embedding
        ? embedding
        : { ...embedding, vector: Array.from(decodeVector(embedding.vector)) },
    ),
  };
}
