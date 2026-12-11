import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  type ClipperSettings,
  DEFAULT_CLIPPER_SETTINGS,
  type UpdateClipperSettings,
} from '@projects/clipper-contracts';
import { clipperSettings } from '@projects/clipper-db-schema';

import type { Db } from './db';

/** A user's settings, with the defaults when they've never changed them. */
export async function settingsOf(
  db: Db,
  userId: string,
): Promise<ClipperSettings> {
  const [row] = await db
    .select({
      uploads: clipperSettings.uploads,
      aiClips: clipperSettings.aiClips,
      indexing: clipperSettings.indexing,
      defaultCutVisibility: clipperSettings.defaultCutVisibility,
    })
    .from(clipperSettings)
    .where(eq(clipperSettings.userId, userId));
  return row ?? DEFAULT_CLIPPER_SETTINGS;
}

/** Users' settings (`clipper.settings`). A user without a row has DEFAULT_CLIPPER_SETTINGS. */
@Injectable()
export class SettingsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  async get(userId: string): Promise<ClipperSettings> {
    return await settingsOf(this.db, userId);
  }

  /** Changes some of the user's settings, making their row (with the defaults) if it's their first. */
  async update(
    userId: string,
    change: UpdateClipperSettings,
  ): Promise<ClipperSettings> {
    // Spelled out, so a setting left out (or undefined) keeps its value rather than nulling it.
    const set: Partial<ClipperSettings> = {};
    if (change.uploads !== undefined) set.uploads = change.uploads;
    if (change.aiClips !== undefined) set.aiClips = change.aiClips;
    if (change.indexing !== undefined) set.indexing = change.indexing;
    if (change.defaultCutVisibility !== undefined) {
      set.defaultCutVisibility = change.defaultCutVisibility;
    }
    const [row] = await this.db
      .insert(clipperSettings)
      .values({ userId, ...DEFAULT_CLIPPER_SETTINGS, ...set })
      .onConflictDoUpdate({ target: clipperSettings.userId, set })
      .returning({
        uploads: clipperSettings.uploads,
        aiClips: clipperSettings.aiClips,
        indexing: clipperSettings.indexing,
        defaultCutVisibility: clipperSettings.defaultCutVisibility,
      });
    if (!row) throw new Error(`Couldn't save user ${userId}'s settings`);
    return row;
  }
}
