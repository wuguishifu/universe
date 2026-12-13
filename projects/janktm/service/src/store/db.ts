import type { UniverseDb } from '@libs/nest-universe-db';
import type { AlbumItemKind, DerivativeKind } from '@projects/janktm-contracts';
import type {
  ALBUM_DERIVATIVE_KINDS,
  ALBUM_ITEM_KINDS,
  albumAlbums,
  albumDerivatives,
  albumItems,
  albumUploads,
} from '@projects/janktm-db-schema';

/** A transaction, or the database itself, for helpers that work in either. */
export type Tx = Parameters<Parameters<UniverseDb['transaction']>[0]>[0];
export type Db = UniverseDb | Tx;

export type AlbumRow = typeof albumAlbums.$inferSelect;
export type ItemRow = typeof albumItems.$inferSelect;
export type DerivativeRow = typeof albumDerivatives.$inferSelect;
export type UploadRow = typeof albumUploads.$inferSelect;

/**
 * Every ID is a UUID, and Postgres refuses to compare a uuid column with anything else, so an ID
 * from a URL is checked first: one that isn't a UUID is one that doesn't exist.
 */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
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
assertSame<Same<(typeof ALBUM_ITEM_KINDS)[number], AlbumItemKind>>();
assertSame<Same<(typeof ALBUM_DERIVATIVE_KINDS)[number], DerivativeKind>>();
