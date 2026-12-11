import { z } from 'zod';

import {
  originalStatusSchema,
  signedThumbnailSchema,
  signThumbnailSchema,
} from './originals';
import {
  clipStatusSchema,
  completedProxySchema,
  createClipSchema,
  createdClipSchema,
  cutSchema,
  errorSchema,
  pipelineStageSchema,
  processedClipSchema,
  proxySpecSchema,
  signedPartsSchema,
  signedProxySchema,
  signPartsSchema,
  signProxySchema,
  uploadPartsSchema,
} from './pipeline';

/** What the desktop app sends and reads, by the name its type gets in Rust. */
const DESKTOP_SCHEMAS = {
  CreateClip: createClipSchema,
  CreatedClip: createdClipSchema,
  UploadParts: uploadPartsSchema,
  SignParts: signPartsSchema,
  SignedParts: signedPartsSchema,
  SignThumbnail: signThumbnailSchema,
  SignedThumbnail: signedThumbnailSchema,
  ProxySpec: proxySpecSchema,
  SignProxy: signProxySchema,
  SignedProxy: signedProxySchema,
  CompletedProxy: completedProxySchema,
  ProcessedClip: processedClipSchema,
  ClipStatus: clipStatusSchema,
  OriginalStatus: originalStatusSchema,
  Cut: cutSchema,
  PipelineStage: pipelineStageSchema,
  ErrorBody: errorSchema,
};

/** Where the generated file is, from this package's root. */
export const DESKTOP_JSON_SCHEMA_PATH = 'schemas/desktop.schema.json';

/**
 * DESKTOP_SCHEMAS as one JSON Schema (draft 7) document, each a definition, for clipper-desktop's
 * `crates/contracts` to generate its Rust types from. Objects allow fields they don't list, so a
 * field added here doesn't break a desktop app built before it.
 */
export function desktopJsonSchema(): string {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries(DESKTOP_SCHEMAS)) {
    registry.add(schema, { id });
  }
  const { schemas } = z.toJSONSchema(registry, {
    target: 'draft-7',
    // 'input' doesn't add `additionalProperties: false` to every object.
    io: 'input',
    uri: (id) => `#/definitions/${id}`,
  });
  const definitions = Object.fromEntries(
    Object.entries(schemas).map(([id, schema]) => {
      const { $schema: _schema, $id: _id, ...rest } = schema;
      return [id, rest];
    }),
  );
  const document = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    $comment:
      'Generated from the zod schemas in projects/clipper/contracts (src/lib/json-schema.ts) by `nx generate-schemas clipper-contracts`. Do not edit.',
    definitions,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}
