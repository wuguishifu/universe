import type { UniverseDb } from '@libs/nest-universe-db';
import type {
  CLIP_CATEGORIES,
  ClipJobState,
  CutVisibility,
  PIPELINE_STAGES,
  RunSource,
} from '@projects/clipper-contracts';
import type {
  CLIPPER_CATEGORIES,
  CLIPPER_CLIP_JOB_STATES,
  CLIPPER_PIPELINE_STAGES,
  CLIPPER_RUN_SOURCES,
  CLIPPER_VISIBILITIES,
  clipperClipJobs,
  clipperClips,
  clipperCuts,
  clipperRuns,
  clipperSegments,
} from '@projects/clipper-db-schema';

/** A transaction, or the database itself, for helpers that work in either. */
export type Tx = Parameters<Parameters<UniverseDb['transaction']>[0]>[0];
export type Db = UniverseDb | Tx;

export type ClipRow = typeof clipperClips.$inferSelect;
export type RunRow = typeof clipperRuns.$inferSelect;
export type ClipJobRow = typeof clipperClipJobs.$inferSelect;
export type SegmentRow = typeof clipperSegments.$inferSelect;
export type CutRow = typeof clipperCuts.$inferSelect;

/**
 * Every ID is a UUID, and Postgres refuses to compare a uuid column with anything else, so an ID
 * from a URL is checked first: one that isn't a UUID is one that doesn't exist.
 */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

/**
 * `recorded_at` as the API has it: "2026-01-04T20:36:37.101", the recording PC's local time.
 * Postgres writes a timestamp with a space and drops trailing zeros from the fraction.
 */
export function formatRecordedAt(value: string | null): string | undefined {
  if (value === null) return undefined;
  const [date, time = ''] = value.split(/[ T]/);
  const [clock, fraction] = time.split('.');
  return fraction === undefined
    ? `${date}T${clock}`
    : `${date}T${clock}.${fraction.padEnd(3, '0').slice(0, 3)}`;
}

// The schema's enums are written out again in the db-schema lib, which only imports drizzle. These
// fail to compile when they drift from the contracts' (in either direction).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const assertSame = <T extends true>(): T | undefined => undefined;
assertSame<
  Same<
    (typeof CLIPPER_PIPELINE_STAGES)[number],
    (typeof PIPELINE_STAGES)[number]
  >
>();
assertSame<
  Same<(typeof CLIPPER_CATEGORIES)[number], (typeof CLIP_CATEGORIES)[number]>
>();
assertSame<Same<(typeof CLIPPER_CLIP_JOB_STATES)[number], ClipJobState>>();
assertSame<Same<(typeof CLIPPER_RUN_SOURCES)[number], RunSource>>();
assertSame<Same<(typeof CLIPPER_VISIBILITIES)[number], CutVisibility>>();
