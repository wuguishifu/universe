import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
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
  SearchMatch,
  UpdateCut,
} from '@projects/clipper-contracts';
import {
  clipperClips,
  clipperCutDescriptions,
  clipperCutEmbeddings,
  clipperCuts,
  clipperSegments,
} from '@projects/clipper-db-schema';

import {
  CANDIDATES_PER_RESULT,
  containsPattern,
  fuseRankings,
  matchOf,
  toVectorLiteral,
} from '../modules/cuts/search';

import { type ClipRow, type CutRow, isUuid, type SegmentRow } from './db';
import { updateDescription } from './descriptions.store';

/**
 * Whose cuts a library lists: all of a user's (their own library), or only their public ones (as
 * other users see them).
 */
export type LibraryScope = { userId: string; publicOnly: boolean };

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
   * A page (from 1) of the scope's current cuts, or the part `filter` picks, by recording time, and
   * how many match in all. Cuts with no recording time sort oldest.
   */
  async libraryPage(
    scope: LibraryScope,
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
    const where = filtered(scope, filter);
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
   * The scope's current cuts (in `filter`) that best match `q`, best first, fused from three
   * rankings: `q` in the title as typed, even inside a word; its words in the title or description
   * (full-text search, English stemming, titles weighted higher); and with `vector`, by meaning,
   * the described cuts nearest to it (exact cosine distance to `model`'s vectors). However far the
   * nearest are, they count: a right match can be further than another search's wrong one, so no
   * cutoff tells them apart.
   *
   * A `publicOnly` scope is searched by title alone. Descriptions are only for a cut's owner, and
   * which cuts a search finds, their order and `match` would each tell others what one says. The
   * vectors are made from descriptions too, so `vector` is ignored.
   */
  async search(
    scope: LibraryScope,
    {
      filter,
      q,
      vector,
      model,
      limit,
    }: {
      filter: LibraryFilter;
      q: string;
      vector: number[] | null;
      model: string;
      limit: number;
    },
  ): Promise<(CutWith & { match: SearchMatch })[]> {
    const where = filtered(scope, filter);
    const candidates = limit * CANDIDATES_PER_RESULT;
    const nearTo = scope.publicOnly ? null : vector;
    const inTitle = await this.joined()
      .where(and(where, ilike(clipperCuts.title, containsPattern(q))))
      .orderBy(
        sql`${clipperClips.recordedAt} desc nulls last`,
        desc(clipperCuts.id),
      )
      .limit(candidates);

    const query = sql`websearch_to_tsquery('english', ${q})`;
    const titleWords = sql`setweight(to_tsvector('english', ${clipperCuts.title}), 'A')`;
    const document = scope.publicOnly
      ? titleWords
      : sql`(${titleWords} || setweight(to_tsvector('english', coalesce(${clipperCutDescriptions.text}, '')), 'B'))`;
    const byWords = await this.db
      .select({ id: clipperCuts.id })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .leftJoin(
        clipperCutDescriptions,
        eq(clipperCutDescriptions.cutId, clipperCuts.id),
      )
      .where(and(where, sql`${document} @@ ${query}`))
      .orderBy(
        sql`ts_rank_cd(${document}, ${query}) desc`,
        desc(clipperCuts.id),
      )
      .limit(candidates);

    const byMeaning = nearTo
      ? await this.nearest(where, nearTo, model, candidates)
      : [];

    const ids = fuseRankings(
      [
        inTitle.map((row) => row.cut.id),
        byWords.map((row) => row.id),
        byMeaning.map((row) => row.cutId),
      ],
      limit,
    );
    if (ids.length === 0) return [];
    const rows = await this.joined().where(inArray(clipperCuts.id, ids));
    const byId = new Map(rows.map((row) => [row.cut.id, row]));
    // Asked of the results themselves: one can be past the end of a list it would belong in.
    const found = await this.db
      .select({
        id: clipperCuts.id,
        inTitle: sql<boolean>`${ilike(clipperCuts.title, containsPattern(q))}`,
        byWords: sql<boolean>`${document} @@ ${query}`,
        distance: nearTo ? distanceTo(nearTo).mapWith(Number) : sql<null>`null`,
      })
      .from(clipperCuts)
      .leftJoin(
        clipperCutDescriptions,
        eq(clipperCutDescriptions.cutId, clipperCuts.id),
      )
      .leftJoin(
        clipperCutEmbeddings,
        and(
          eq(clipperCutEmbeddings.cutId, clipperCuts.id),
          eq(clipperCutEmbeddings.model, model),
        ),
      )
      .where(inArray(clipperCuts.id, ids));
    const matches = new Map(found.map((row) => [row.id, matchOf(row)]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      const match = matches.get(id);
      return row && match ? [{ ...row, match }] : [];
    });
  }

  /** The user's cuts nearest to `vector`, with how far, for `try-search`. */
  async distances(
    userId: string,
    vector: number[],
    model: string,
    limit: number,
  ): Promise<{ cutId: string; distance: number }[]> {
    return await this.nearest(
      library({ userId, publicOnly: false }),
      vector,
      model,
      limit,
    );
  }

  private async nearest(
    where: SQL | undefined,
    vector: number[],
    model: string,
    limit: number,
  ): Promise<{ cutId: string; distance: number }[]> {
    const distance = distanceTo(vector);
    return await this.db
      .select({
        cutId: clipperCuts.id,
        distance: distance.mapWith(Number).as('distance'),
      })
      .from(clipperCutEmbeddings)
      .innerJoin(clipperCuts, eq(clipperCutEmbeddings.cutId, clipperCuts.id))
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .where(and(where, eq(clipperCutEmbeddings.model, model)))
      .orderBy(distance)
      .limit(limit);
  }

  /**
   * Every game the scope has current cuts of (by name) and every category, each counted within the
   * other filter. Cuts with no game aren't listed under any game.
   */
  async filters(
    scope: LibraryScope,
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
      .where(and(library(scope), isNotNull(clipperClips.game)))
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
      .where(library(scope))
      .groupBy(clipperSegments.category)
      // An enum sorts in the order its values were declared.
      .orderBy(asc(clipperSegments.category));
    return { games, categories };
  }

  /**
   * Renames the user's cut, rewrites its description, or makes it public or private. A visibility change moves
   * `visibilityVersion` on, so a link copied afterwards is new to link previews. Null for a cut
   * that isn't theirs, the same as one that doesn't exist.
   */
  async update(
    userId: string,
    cutId: string,
    change: UpdateCut,
  ): Promise<{
    title: string;
    visibility: CutVisibility;
    visibilityVersion: number;
    description: string | null;
    /** Whether to embed it for search again, as its title or description changed. */
    needsEmbedding: boolean;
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
      const described = await updateDescription(tx, cut.id, change.description);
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
        return {
          title,
          visibility,
          visibilityVersion,
          description: described.text,
          needsEmbedding: described.needsEmbedding,
        };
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
      if (!updated) return null;
      return {
        ...updated,
        description: described.text,
        needsEmbedding: described.needsEmbedding || 'title' in changes,
      };
    });
  }

  /**
   * Deletes the user's cut. Its segment, clip job and their costs stay. False for a cut that isn't theirs, the same as one that doesn't exist.
   */
  async delete(userId: string, cutId: string): Promise<boolean> {
    if (!isUuid(cutId)) return false;
    return await this.db.transaction(async (tx) => {
      const [cut] = await tx
        .select({ clipId: clipperCuts.clipId })
        .from(clipperCuts)
        .where(eq(clipperCuts.id, cutId))
        .for('update');
      if (!cut) return false;
      const [clip] = await tx
        .select({ userId: clipperClips.userId })
        .from(clipperClips)
        .where(eq(clipperClips.id, cut.clipId));
      if (clip?.userId !== userId) return false;
      await tx.delete(clipperCuts).where(eq(clipperCuts.id, cutId));
      return true;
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

/** The scope's current cuts in one game and/or category, or all of them. */
function filtered(scope: LibraryScope, filter: LibraryFilter): SQL | undefined {
  return and(
    library(scope),
    filter.game !== undefined ? eq(clipperClips.game, filter.game) : undefined,
    filter.category !== undefined
      ? eq(clipperSegments.category, filter.category)
      : undefined,
  );
}

/** A scope's library: the user's cuts that a newer clip job hasn't replaced, maybe only public. */
function library({ userId, publicOnly }: LibraryScope): SQL | undefined {
  return and(
    eq(clipperClips.userId, userId),
    isNull(clipperCuts.supersededAt),
    publicOnly ? eq(clipperCuts.visibility, 'public') : undefined,
  );
}

/** How far a cut's vector is from `vector` in meaning (cosine distance), in SQL. */
function distanceTo(vector: number[]) {
  return sql<number>`${clipperCutEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`;
}
