import type { UniverseDb } from '@libs/nest-universe-db';
import type {
  AlbumItemKind,
  DerivativeKind,
} from '@libs/photos-library-contracts';
import type {
  PHOTOS_LIBRARY_DERIVATIVE_KINDS,
  PHOTOS_LIBRARY_ITEM_KINDS,
  PhotosLibrarySchema,
} from '@libs/photos-library-db-schema';

/** A transaction, or the database itself, for helpers that work in either. */
export type Tx = Parameters<Parameters<UniverseDb['transaction']>[0]>[0];
export type Db = UniverseDb | Tx;

// Rows as the stores read them: a table's own columns (see `LibraryTables.columns`).
export type AlbumRow = PhotosLibrarySchema['albums']['$inferSelect'];
export type ItemRow = PhotosLibrarySchema['items']['$inferSelect'];
export type DerivativeRow = PhotosLibrarySchema['derivatives']['$inferSelect'];
export type UploadRow = PhotosLibrarySchema['uploads']['$inferSelect'];

/**
 * Every ID is a UUID, and Postgres refuses to compare a uuid column with anything else, so an ID
 * from a URL is checked first: one that isn't a UUID is one that doesn't exist.
 */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

/** Whether a query failed on a unique constraint. Drizzle wraps Postgres' error as its `cause`. */
export function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    ('code' in error && error.code === '23505') ||
    isUniqueViolation(error.cause)
  );
}

/** A timestamp column as the API has it: milliseconds since the epoch. */
export function ms(date: Date): number;
export function ms(date: Date | null): number | null;
export function ms(date: Date | null): number | null {
  return date === null ? null : date.getTime();
}

// The schema's enums are written out again in the db-schema lib, which only imports drizzle. These
// fail to compile when they drift from the contracts' (in either direction).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const assertSame = <T extends true>(): T | undefined => undefined;
assertSame<Same<(typeof PHOTOS_LIBRARY_ITEM_KINDS)[number], AlbumItemKind>>();
assertSame<
  Same<(typeof PHOTOS_LIBRARY_DERIVATIVE_KINDS)[number], DerivativeKind>
>();
