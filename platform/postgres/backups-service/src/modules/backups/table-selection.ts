// No imports, so the spec can run this file on Node's type stripping.

export type CatalogTable = {
  schema: string;
  table: string;
  /** Null if the table has never been analyzed. */
  estimatedRows: number | null;
  sizeBytes: number;
  /**
   * For a partition, the root of its partition tree. A pattern matches a partition by its own name
   * or by its root's, so naming the table the app uses covers every partition, and a single
   * partition can still be named (e.g. excluded) on its own.
   */
  partitionOf?: { schema: string; table: string } | null;
};

export type NamedTable = Omit<CatalogTable, 'schema' | 'table'> & {
  /** `schema.table`. */
  name: string;
  schema: string;
  table: string;
};

export type ForeignKey = {
  name: string;
  /** The referencing table, `schema.table`. */
  from: string;
  /** The referenced table, `schema.table`. */
  to: string;
};

export type TableRules = { include: string[]; exclude: string[] };

export type TableSelection = {
  withData: NamedTable[];
  excluded: NamedTable[];
  unclassified: NamedTable[];
  /** Foreign keys a restore would fail on, and patterns that match no table. */
  problems: string[];
};

/** `*` is any run of characters within its part; everything else is literal. */
function globToRegExp(glob: string): RegExp {
  const source = glob
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`);
}

/** Whether a `schema.table` pattern matches a table. The wildcard can't cross the dot. */
export function patternMatches(
  pattern: string,
  schema: string,
  table: string,
): boolean {
  const dot = pattern.indexOf('.');
  if (dot < 0) return false;
  return (
    globToRegExp(pattern.slice(0, dot)).test(schema) &&
    globToRegExp(pattern.slice(dot + 1)).test(table)
  );
}

/**
 * Sorts the database's tables into those whose rows are backed up (matched by `include` and not
 * `exclude`), those left out on purpose (`exclude`), and those in neither list. Unclassified tables
 * are left out like excluded ones: only what's allowed is backed up.
 */
export function selectTables(
  tables: CatalogTable[],
  foreignKeys: ForeignKey[],
  rules: TableRules,
): TableSelection {
  const selection: TableSelection = {
    withData: [],
    excluded: [],
    unclassified: [],
    problems: [],
  };
  const used = new Set<string>();
  /** Whether any of `patterns` matches; every one that does counts as used. */
  const matchesAny = (
    patterns: string[],
    { schema, table }: { schema: string; table: string },
  ) => {
    const matching = patterns.filter((p) => patternMatches(p, schema, table));
    for (const pattern of matching) used.add(pattern);
    return matching.length > 0;
  };

  for (const table of tables) {
    const named = { ...table, name: `${table.schema}.${table.table}` };
    // A partition answers to its own name and to its root's, so a pattern can name either.
    const names = table.partitionOf ? [table, table.partitionOf] : [table];
    // Every name and both lists are checked (map, not some), so a pattern counts as used even
    // where another one decides.
    const excluded = names
      .map((n) => matchesAny(rules.exclude, n))
      .some(Boolean);
    const included = names
      .map((n) => matchesAny(rules.include, n))
      .some(Boolean);
    if (excluded) selection.excluded.push(named);
    else if (included) selection.withData.push(named);
    else selection.unclassified.push(named);
  }

  const withData = new Set(selection.withData.map(({ name }) => name));
  for (const { name, from, to } of foreignKeys) {
    if (from !== to && withData.has(from) && !withData.has(to)) {
      selection.problems.push(
        `${from} references ${to} (${name}), but ${to}'s rows aren't backed up, so restoring fails on that key. Include ${to}, or exclude ${from}.`,
      );
    }
  }
  for (const [list, patterns] of [
    ['include', rules.include],
    ['exclude', rules.exclude],
  ] as const) {
    for (const pattern of patterns) {
      if (!used.has(pattern)) {
        selection.problems.push(
          `tables.${list} has "${pattern}", which matches no table.`,
        );
      }
    }
  }
  return selection;
}
