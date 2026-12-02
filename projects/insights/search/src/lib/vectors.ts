// Pure, with no imports, so `node --test` can load it on Node's type stripping.

/** A vector in pgvector's text form (`[1,2,3]`), to cast to `vector` or `halfvec` in SQL. */
export function toVectorLiteral(vector: readonly number[]): string {
  if (vector.length === 0) throw new Error('A vector needs at least one value');
  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new Error(`Vectors can't hold ${value}`);
    }
  }
  return `[${vector.join(',')}]`;
}
