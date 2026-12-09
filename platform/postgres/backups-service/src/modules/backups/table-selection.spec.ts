// Run with `nx test postgres-backups-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  type CatalogTable,
  patternMatches,
  selectTables,
} from './table-selection.ts';

const table = (name: string): CatalogTable => {
  const [schema = '', tableName = ''] = name.split('.');
  return { schema, table: tableName, estimatedRows: 10, sizeBytes: 8192 };
};
const names = (tables: { name: string }[]) => tables.map(({ name }) => name);

describe('patternMatches', () => {
  it('matches whole names', () => {
    assert.equal(patternMatches('finance.items', 'finance', 'items'), true);
    assert.equal(
      patternMatches('finance.items', 'finance', 'items_old'),
      false,
    );
    assert.equal(patternMatches('finance.item', 'finance', 'items'), false);
  });

  it('takes * as any run of characters within its part', () => {
    assert.equal(patternMatches('finance.*', 'finance', 'items'), true);
    assert.equal(patternMatches('*.*', 'public', 'events'), true);
    assert.equal(
      patternMatches('insights.*_embeddings', 'insights', 'message_embeddings'),
      true,
    );
    assert.equal(
      patternMatches('insights.*_embeddings', 'insights', 'messages'),
      false,
    );
  });

  it('takes everything else literally', () => {
    assert.equal(patternMatches('a.b_c', 'a', 'bxc'), false);
    assert.equal(patternMatches('a.b+', 'a', 'bb'), false);
    assert.equal(patternMatches('a.b+', 'a', 'b+'), true);
  });
});

describe('selectTables', () => {
  const tables = [
    'finance.items',
    'finance.transactions',
    'insights.messages',
    'insights.message_embeddings',
    'clipper.clips',
  ].map(table);

  it('sorts tables into data, excluded and unclassified, with exclude winning', () => {
    const selection = selectTables(tables, [], {
      include: ['finance.*', 'insights.*'],
      exclude: ['insights.*_embeddings'],
    });
    assert.deepEqual(names(selection.withData), [
      'finance.items',
      'finance.transactions',
      'insights.messages',
    ]);
    assert.deepEqual(names(selection.excluded), [
      'insights.message_embeddings',
    ]);
    assert.deepEqual(names(selection.unclassified), ['clipper.clips']);
    assert.deepEqual(selection.problems, []);
  });

  it("reports a foreign key from a backed-up table into one that isn't", () => {
    const selection = selectTables(
      tables,
      [
        {
          name: 'tx_item_fk',
          from: 'finance.transactions',
          to: 'finance.items',
        },
        // The other way round is fine: the referencing table comes back empty.
        {
          name: 'embedding_message_fk',
          from: 'insights.message_embeddings',
          to: 'insights.messages',
        },
      ],
      { include: ['finance.transactions', 'insights.messages'], exclude: [] },
    );
    assert.equal(selection.problems.length, 1);
    assert.match(
      selection.problems[0] ?? '',
      /finance\.transactions references finance\.items/,
    );
  });

  it('ignores a table referencing itself', () => {
    const selection = selectTables(
      tables,
      [{ name: 'parent_fk', from: 'clipper.clips', to: 'clipper.clips' }],
      { include: ['clipper.clips'], exclude: [] },
    );
    assert.deepEqual(selection.problems, []);
  });

  it('reports patterns that match nothing', () => {
    const selection = selectTables(tables, [], {
      include: ['finance.*', 'finanse.*'],
      exclude: ['clipper.cut_embeddings'],
    });
    assert.deepEqual(selection.problems, [
      'tables.include has "finanse.*", which matches no table.',
      'tables.exclude has "clipper.cut_embeddings", which matches no table.',
    ]);
  });

  it('counts an include pattern as used even where exclude wins', () => {
    const selection = selectTables(tables, [], {
      include: ['insights.message_embeddings', 'finance.*'],
      exclude: ['insights.*_embeddings'],
    });
    assert.deepEqual(selection.problems, []);
  });

  it('counts every pattern that matches a table as used, not only the first', () => {
    const selection = selectTables(tables, [], {
      include: ['finance.*', 'finance.items', '*.*'],
      exclude: [],
    });
    assert.deepEqual(selection.problems, []);
  });

  const partition = (name: string, root: string): CatalogTable => {
    const [rootSchema = '', rootTable = ''] = root.split('.');
    return {
      ...table(name),
      partitionOf: { schema: rootSchema, table: rootTable },
    };
  };

  it('backs a partition up as its root is', () => {
    const selection = selectTables(
      [
        table('public.events'),
        partition('public.events_2026', 'public.events'),
        partition('public.events_2026_12', 'public.events'),
        table('insights.message_embeddings'),
        partition(
          'insights.message_embeddings_a',
          'insights.message_embeddings',
        ),
      ],
      [],
      { include: ['public.events'], exclude: ['insights.*_embeddings'] },
    );
    assert.deepEqual(names(selection.withData), [
      'public.events',
      'public.events_2026',
      'public.events_2026_12',
    ]);
    assert.deepEqual(names(selection.excluded), [
      'insights.message_embeddings',
      'insights.message_embeddings_a',
    ]);
    assert.deepEqual(selection.unclassified, []);
    assert.deepEqual(selection.problems, []);
  });

  it('lets a pattern name a single partition', () => {
    const selection = selectTables(
      [
        table('public.events'),
        partition('public.events_2025', 'public.events'),
        partition('public.events_2026', 'public.events'),
      ],
      [],
      { include: ['public.events'], exclude: ['public.events_2025'] },
    );
    assert.deepEqual(names(selection.withData), [
      'public.events',
      'public.events_2026',
    ]);
    assert.deepEqual(names(selection.excluded), ['public.events_2025']);
    assert.deepEqual(selection.problems, []);
  });
});
