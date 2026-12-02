export * from './lib/embeddings-client.module';
export * from './lib/embeddings-client.service';
export {
  decodeEmbeddingResult,
  decodeVector,
  type DecodedEmbedding,
  type DecodedEmbeddingResult,
  MAX_EMBEDDING_INPUTS,
} from '@platform/embeddings-contracts';
