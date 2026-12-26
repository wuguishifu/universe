import { gte, sql } from 'drizzle-orm';

import {
  clipperClipJobAttempts,
  clipperCutDescriptionCharges,
} from '@projects/clipper-db-schema';

import type { Db } from './db';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The start of the UTC day `at` is in. */
export function startOfUtcDay(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

/**
 * What Gemini has cost since `since`, for the daily cap: every attempt that ended, and every
 * call to describe a cut.
 */
export async function spentSince(db: Db, since: number): Promise<number> {
  const from = new Date(since);
  const [attempts] = await db
    .select({
      usd: sql<number>`coalesce(sum(${clipperClipJobAttempts.costUsd}), 0)`.mapWith(
        Number,
      ),
    })
    .from(clipperClipJobAttempts)
    .where(gte(clipperClipJobAttempts.finishedAt, from));
  const [descriptions] = await db
    .select({
      usd: sql<number>`coalesce(sum(${clipperCutDescriptionCharges.costUsd}), 0)`.mapWith(
        Number,
      ),
    })
    .from(clipperCutDescriptionCharges)
    .where(gte(clipperCutDescriptionCharges.createdAt, from));
  return (attempts?.usd ?? 0) + (descriptions?.usd ?? 0);
}
