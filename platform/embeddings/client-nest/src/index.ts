export * from './lib/embeddings-client.module';
export * from './lib/embeddings-client.service';
export {
  decodeEmbeddingResult,
  decodeVector,
  type DecodedEmbedding,
  type DecodedEmbeddingResult,
  type EmbeddingFailure,
  type EmbeddingFailureCode,
  type EmbeddingInput,
  type EmbeddingRole,
  isEmbeddingFailure,
  MAX_EMBEDDING_INPUTS,
  textInput,
} from '@platform/embeddings-contracts';
