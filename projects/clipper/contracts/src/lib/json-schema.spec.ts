// Run with `nx test clipper-contracts`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DESKTOP_JSON_SCHEMA_PATH, desktopJsonSchema } from './json-schema.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('desktop JSON Schema', () => {
  it('is up to date with the zod schemas (run `nx generate-schemas clipper-contracts`)', () => {
    const committed = readFileSync(
      join(root, DESKTOP_JSON_SCHEMA_PATH),
      'utf8',
    );
    assert.equal(committed.replace(/\r\n/g, '\n'), desktopJsonSchema());
  });
});
