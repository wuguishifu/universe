import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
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
  clipperCutEmbeddings,
  clipperCuts,
  clipperCutTranscripts,
  clipperSegments,
} from '@projects/clipper-db-schema';

import {
  CANDIDATES_PER_RESULT,
  containsPattern,
  fuseRankings,
  toVectorLiteral,
} from '../modules/cuts/search';

import { type ClipRow, type CutRow, isUuid, type SegmentRow } from './db';

/**
 * Whose cuts a library lists: all of a user's (their own library), or only their public ones (as
 * other users see them).
 */
export type LibraryScope = { userId: string; publicOnly: boolean };

/** A cut with its clip and the segment it's of. */
export type CutWith = { cut: CutRow; clip: ClipRow; segment: SegmentRow };

/** A search's results, best first, with where its words were said in the cuts they were. */
export type SearchResults = {
  cuts: CutWith[];
  matches: Map<string, SearchMatch>;
};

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
   * The scope's current cuts (in `filter`) that best match `q`, best first: by its words, in their
   * titles and transcripts (Postgres full-text search, English stemming, titles weighted above
   * transcripts), and with `vector`, by meaning (exact cosine distance to their vectors from
   * `model`). The two rankings are fused. A cut whose transcript has the words gets the line that
   * matches best.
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
  ): Promise<SearchResults> {
    const where = filtered(scope, filter);
    const candidates = limit * CANDIDATES_PER_RESULT;
    const query = sql`websearch_to_tsquery('english', ${q})`;
    const document = sql`(setweight(to_tsvector('english', ${clipperCuts.title}), 'A') || setweight(to_tsvector('english', coalesce(${clipperCutTranscripts.text}, '')), 'B'))`;
    const byWords = await this.db
      .select({ id: clipperCuts.id })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .leftJoin(
        clipperCutTranscripts,
        eq(clipperCutTranscripts.cutId, clipperCuts.id),
      )
      .where(and(where, sql`${document} @@ ${query}`))
      .orderBy(
        sql`ts_rank_cd(${document}, ${query}) desc`,
        desc(clipperCuts.id),
      )
      .limit(candidates);
    const byMeaning = vector
      ? await this.db
          .select({ id: clipperCuts.id })
          .from(clipperCutEmbeddings)
          .innerJoin(
            clipperCuts,
            eq(clipperCutEmbeddings.cutId, clipperCuts.id),
          )
          .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
          .innerJoin(
            clipperSegments,
            eq(clipperCuts.segmentId, clipperSegments.id),
          )
          .where(and(where, eq(clipperCutEmbeddings.model, model)))
          // No index on purpose (see cut_embeddings): exact, so a filter never hides a match.
          .orderBy(
            sql`${clipperCutEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`,
          )
          .limit(candidates)
      : [];

    const ids = fuseRankings(
      [byWords.map((row) => row.id), byMeaning.map((row) => row.id)],
      limit,
    );
    if (ids.length === 0) return { cuts: [], matches: new Map() };
    const rows = await this.joined().where(inArray(clipperCuts.id, ids));
    const byId = new Map(rows.map((row) => [row.cut.id, row]));
    const wordHits = new Set(byWords.map((row) => row.id));
    return {
      cuts: ids.flatMap((id) => byId.get(id) ?? []),
      matches: await this.matchingLines(
        ids.filter((id) => wordHits.has(id)),
        wordsMatch(q),
      ),
    };
  }

  /**
   * The scope's current cuts (in `filter`) whose title or transcript has `q` in it, as typed in any
   * case, even inside a word (`ILIKE '%q%'`), as find-in-page does: the ones with it in their
   * title first, then the newest. Each comes with the first line of its transcript that has it.
   */
  async searchText(
    scope: LibraryScope,
    { filter, q, limit }: { filter: LibraryFilter; q: string; limit: number },
  ): Promise<SearchResults> {
    const pattern = containsPattern(q);
    const inTitle = sql`${clipperCuts.title} ilike ${pattern}`;
    const cuts = await this.joined()
      .leftJoin(
        clipperCutTranscripts,
        eq(clipperCutTranscripts.cutId, clipperCuts.id),
      )
      .where(
        and(
          filtered(scope, filter),
          or(inTitle, sql`${clipperCutTranscripts.text} ilike ${pattern}`),
        ),
      )
      .orderBy(
        sql`${inTitle} desc`,
        sql`${clipperClips.recordedAt} desc nulls last`,
        desc(clipperCuts.id),
      )
      .limit(limit);
    const rows = cuts.map(({ cut, clip, segment }) => ({ cut, clip, segment }));
    return {
      cuts: rows,
      matches: await this.matchingLines(
        rows.map(({ cut }) => cut.id),
        { matches: sql`line ->> 'text' ilike ${pattern}` },
      ),
    };
  }

  /**
   * For each cut, the line of its transcript that `match` picks: the best ranked, then the
   * earliest. A cut whose search was only in its title has none.
   */
  private async matchingLines(
    cutIds: string[],
    { matches, rank }: LineMatch,
  ): Promise<Map<string, SearchMatch>> {
    if (cutIds.length === 0) return new Map();
    const rows = await this.db.execute<{
      cut_id: string;
      text: string;
      start_ms: number;
    }>(sql`
      select distinct on (${clipperCutTranscripts.cutId})
        ${clipperCutTranscripts.cutId} as cut_id,
        line ->> 'text' as text,
        (line ->> 'startMs')::double precision as start_ms
      from ${clipperCutTranscripts},
        jsonb_array_elements(coalesce(${clipperCutTranscripts.segments}, '[]'::jsonb)) as line
      where ${inArray(clipperCutTranscripts.cutId, cutIds)}
        and ${matches}
      order by ${clipperCutTranscripts.cutId},
        ${rank ? sql`${rank} desc,` : sql``}
        (line ->> 'startMs')::double precision`);
    return new Map(
      [...rows].map((row) => [
        row.cut_id,
        { text: row.text.trim(), startMs: Number(row.start_ms) },
      ]),
    );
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

  /**
   * Deletes the user's cut with its transcript and vectors. Its segment, clip job and their costs
   * stay. False for a cut that isn't theirs, the same as one that doesn't exist.
   */
  async delete(userId: string, cutId: string): Promise<boolean> {
    if (!isUuid(cutId)) return false;
    return await this.db.transaction(async (tx) => {
      // The transcript first, then the cut: storing a vector locks them in that order (its row,
      // then the cut its foreign key points at), so the two never wait on each other.
      await tx
        .select({ cutId: clipperCutTranscripts.cutId })
        .from(clipperCutTranscripts)
        .where(eq(clipperCutTranscripts.cutId, cutId))
        .for('update');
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
      await tx
        .delete(clipperCutEmbeddings)
        .where(eq(clipperCutEmbeddings.cutId, cutId));
      await tx
        .delete(clipperCutTranscripts)
        .where(eq(clipperCutTranscripts.cutId, cutId));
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

/** Which transcript lines (`line`, one of a transcript's segments) match, and how well. */
type LineMatch = { matches: SQL; rank?: SQL };

/** Lines with a full-text search's words, best ranked first. */
function wordsMatch(q: string): LineMatch {
  const line = sql`to_tsvector('english', line ->> 'text')`;
  const query = sql`websearch_to_tsquery('english', ${q})`;
  return {
    matches: sql`${line} @@ ${query}`,
    rank: sql`ts_rank_cd(${line}, ${query})`,
  };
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
