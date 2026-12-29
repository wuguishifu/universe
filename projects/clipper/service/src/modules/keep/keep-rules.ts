// Only type imports, so the spec can run this file on Node's type stripping.
import type { LastResults } from '../../store/cut-backups.store';
import type { CutFacts } from '../../store/cuts.store';

const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** How many backups the hourly job queues at most, and how many deletes. */
const BATCH = 100;
/** How long it stops for after one fails. */
const PAUSE_MS = 6 * HOUR_MS;

/**
 * How many backups the hourly job queues now, or deletes, by how each last went. Each one that fails sends a notification,
 * and a wrong bucket or permission fails them all, so until one has worked, and again after one
 * fails, it tries a single one.
 */
export function batchSize(
  { lastOkAt, lastFailedAt }: LastResults,
  now: Date,
): number {
  const failing =
    lastFailedAt !== null && (lastOkAt === null || lastFailedAt > lastOkAt);
  if (failing) {
    return now.getTime() - lastFailedAt.getTime() < PAUSE_MS ? 0 : 1;
  }
  return lastOkAt === null ? 1 : BATCH;
}

/** When a cut is kept if nobody keeps or deletes it first; null once it's kept. */
export function autoKeepAt(
  cut: { createdAt: Date; keptAt: Date | null },
  days: number,
): Date | null {
  return cut.keptAt === null
    ? new Date(cut.createdAt.getTime() + days * DAY_MS)
    : null;
}

/** A cut's properties for analytics. What Gemini chose is null for one made by hand. */
export function cutProperties(cut: CutFacts, now: Date) {
  const byHand = cut.runSource === 'edit';
  const { model } = cut.runOptions;
  return {
    cutId: cut.cutId,
    clipJobId: cut.clipJobId,
    source: byHand ? 'editor' : 'ai',
    category: cut.category,
    game: cut.game,
    durationSec: cut.durationSec,
    visibility: cut.visibility,
    model: !byHand && typeof model === 'string' ? model : null,
    promptVersion: byHand ? null : cut.promptVersion,
    confidence: byHand ? null : cut.confidence,
    ageSec: Math.round((now.getTime() - cut.createdAt.getTime()) / 1000),
    keptBy: cut.keptBy,
    backedUp: cut.backedUpAt !== null,
  };
}
