import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  isNotNull,
  isNull,
  type SQL,
  sql,
} from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type {
  CutVisibility,
  LibraryFilter,
  LibraryFilters,
  LibraryOrder,
  UpdateCut,
} from '@projects/clipper-contracts';
import {
  clipperClips,
  clipperCuts,
  clipperSegments,
} from '@projects/clipper-db-schema';

import { type ClipRow, type CutRow, isUuid, type SegmentRow } from './db';

/** A cut with its clip and the segment it's of. */
export type CutWith = { cut: CutRow; clip: ClipRow; segment: SegmentRow };

/** Cuts: users' libraries, and share pages. */
@Injectable()
export class CutsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  async find(cutId: string): Promise<CutWith | null> {
    if (!isUuid(cutId)) return null;
    const [row] = await this.joined().where(eq(clipperCuts.id, cutId));
    return row ?? null;
  }

  /**
   * A page (from 1) of the user's current cuts, or the part `filter` picks, by recording time, and
   * how many match in all. Cuts with no recording time sort oldest.
   */
  async libraryPage(
    userId: string,
    {
      filter,
      order,
      page,
      pageSize,
    }: {
      filter: LibraryFilter;
      order: LibraryOrder;
      page: number;
      pageSize: number;
    },
  ): Promise<{ total: number; cuts: CutWith[] }> {
    const where = and(
      library(userId),
      filter.game !== undefined
        ? eq(clipperClips.game, filter.game)
        : undefined,
      filter.category !== undefined
        ? eq(clipperSegments.category, filter.category)
        : undefined,
    );
    const [counted] = await this.db
      .select({ total: count() })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .where(where);
    const cuts = await this.joined()
      .where(where)
      .orderBy(
        order === 'desc'
          ? sql`${clipperClips.recordedAt} desc nulls last`
          : sql`${clipperClips.recordedAt} asc nulls first`,
        // Cuts of one clip were recorded at once: then by when they were made, and their order.
        order === 'desc' ? desc(clipperCuts.id) : asc(clipperCuts.id),
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return { total: counted?.total ?? 0, cuts };
  }

  /**
   * Every game the user has current cuts of (by name) and every category, each counted within the
   * other filter. Cuts with no game aren't listed under any game.
   */
  async filters(
    userId: string,
    filter: LibraryFilter,
  ): Promise<LibraryFilters> {
    const countWhere = (condition: SQL | undefined) =>
      condition
        ? sql<number>`count(*) filter (where ${condition})`.mapWith(Number)
        : count();
    const games = await this.db
      .select({
        game: sql<string>`${clipperClips.game}`,
        count: countWhere(
          filter.category !== undefined
            ? eq(clipperSegments.category, filter.category)
            : undefined,
        ),
      })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .where(and(library(userId), isNotNull(clipperClips.game)))
      .groupBy(clipperClips.game)
      .orderBy(asc(clipperClips.game));
    const categories = await this.db
      .select({
        category: clipperSegments.category,
        count: countWhere(
          filter.game !== undefined
            ? eq(clipperClips.game, filter.game)
            : undefined,
        ),
      })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .where(library(userId))
      .groupBy(clipperSegments.category)
      // An enum sorts in the order its values were declared.
      .orderBy(asc(clipperSegments.category));
    return { games, categories };
  }

  /**
   * Renames the user's cut, or makes it public or private. A visibility change moves
   * `visibilityVersion` on, so a link copied afterwards is new to link previews. Null for a cut
   * that isn't theirs, the same as one that doesn't exist. `renamed` says whether the title
   * changed, which changes what search embeds.
   */
  async update(
    userId: string,
    cutId: string,
    change: UpdateCut,
  ): Promise<{
    title: string;
    visibility: CutVisibility;
    visibilityVersion: number;
    renamed: boolean;
  } | null> {
    if (!isUuid(cutId)) return null;
    return await this.db.transaction(async (tx) => {
      // Locked on its own: Postgres won't lock one table of a join by its schema-qualified name.
      const [cut] = await tx
        .select()
        .from(clipperCuts)
        .where(eq(clipperCuts.id, cutId))
        .for('no key update');
      if (!cut) return null;
      const [clip] = await tx
        .select({ userId: clipperClips.userId })
        .from(clipperClips)
        .where(eq(clipperClips.id, cut.clipId));
      if (clip?.userId !== userId) return null;
      const changes = {
        ...(change.title !== undefined &&
          change.title !== cut.title && { title: change.title }),
        ...(change.visibility !== undefined &&
          change.visibility !== cut.visibility && {
            visibility: change.visibility,
            visibilityVersion: cut.visibilityVersion + 1,
          }),
      };
      // Asking for what it already is (making a public cut public) changes nothing.
      if (Object.keys(changes).length === 0) {
        const { title, visibility, visibilityVersion } = cut;
        return { title, visibility, visibilityVersion, renamed: false };
      }
      const [updated] = await tx
        .update(clipperCuts)
        .set(changes)
        .where(eq(clipperCuts.id, cut.id))
        .returning({
          title: clipperCuts.title,
          visibility: clipperCuts.visibility,
          visibilityVersion: clipperCuts.visibilityVersion,
        });
      return updated ? { ...updated, renamed: 'title' in changes } : null;
    });
  }

  private joined() {
    return this.db
      .select({
        cut: clipperCuts,
        clip: clipperClips,
        segment: clipperSegments,
      })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .$dynamic();
  }
}

/** A user's library: their cuts that a newer clip job hasn't replaced. */
function library(userId: string): SQL | undefined {
  return and(eq(clipperClips.userId, userId), isNull(clipperCuts.supersededAt));
}
