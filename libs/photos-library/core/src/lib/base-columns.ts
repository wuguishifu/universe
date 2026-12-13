// Only drizzle, so its spec can run this file on Node's type stripping.
import { getTableColumns, type Table } from 'drizzle-orm';

/** `table`'s columns that `base` has too. */
export function baseColumns<T extends Table>(
  table: T,
  base: Table,
): T['_']['columns'] {
  const keys = new Set(Object.keys(getTableColumns(base)));
  const columns = Object.fromEntries(
    Object.entries(getTableColumns(table)).filter(([key]) => keys.has(key)),
  );
  // `T` is typed as the base table, so its columns are exactly the ones kept.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return columns as T['_']['columns'];
}
