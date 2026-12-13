// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import { getTableColumns } from 'drizzle-orm';
import { pgSchema, text, vector } from 'drizzle-orm/pg-core';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// The package's entry can't load on Node's type stripping (extensionless imports); schema.ts only
// imports drizzle.
// eslint-disable-next-line @nx/enforce-module-boundaries
import { createPhotosLibrarySchema } from '../../../db-schema/src/lib/schema.ts';

import { baseColumns } from './base-columns.ts';

describe('baseColumns', () => {
  it("keeps a table's own columns and leaves out a project's extra ones", () => {
    const reference = createPhotosLibrarySchema(pgSchema('reference'));
    const extended = createPhotosLibrarySchema(pgSchema('extended'), {
      items: {
        columns: {
          embedding: vector('embedding', { dimensions: 3 }),
          caption: text('caption'),
        },
      },
    });

    const columns = baseColumns(extended.items, reference.items);
    assert.deepEqual(
      Object.keys(columns).sort(),
      Object.keys(getTableColumns(reference.items)).sort(),
    );
    assert.ok(!('embedding' in columns));
    assert.ok(!('caption' in columns));
    // The extended table's own columns, so queries name its schema.
    assert.equal(columns.id, extended.items.id);
  });
});
