// No imports, so the spec can run this file on Node's type stripping.

export type CatalogTable = {
  schema: string;
  table: string;
  /** Null if the table has never been analyzed. */
  estimatedRows: number | null;
  sizeBytes: number;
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
  const firstMatch = (patterns: string[], { schema, table }: CatalogTable) => {
    const pattern = patterns.find((p) => patternMatches(p, schema, table));
    if (pattern !== undefined) used.add(pattern);
    return pattern;
  };

  for (const table of tables) {
    const named = { ...table, name: `${table.schema}.${table.table}` };
    // Both are checked so every pattern that matches something counts as used.
    const excluded = firstMatch(rules.exclude, table) !== undefined;
    const included = firstMatch(rules.include, table) !== undefined;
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
