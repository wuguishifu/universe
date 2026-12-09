import { z } from 'zod';

import { CLIP_CATEGORIES, SEGMENT_LIMITS } from './outcome';

/** Who can open a cut's share page and play it: only its owner, or anyone with the link. */
export const CUT_VISIBILITIES = ['private', 'public'] as const;
export const cutVisibilitySchema = z.enum(CUT_VISIBILITIES);
export type CutVisibility = z.infer<typeof cutVisibilitySchema>;

/** How many cuts a page of the library holds. */
export const LIBRARY_PAGE_SIZE = 48;

/** How many cuts a search returns, best first. A search has one page. */
export const LIBRARY_SEARCH_LIMIT = 50;

/** The longest search the library takes. */
export const MAX_LIBRARY_SEARCH_LENGTH = 200;

/** By recording time: `desc` is newest first. */
export const libraryOrderSchema = z.enum(['asc', 'desc']);
export type LibraryOrder = z.infer<typeof libraryOrderSchema>;

/** What narrows the library: one game, one category, or both. */
export const libraryFilterSchema = z.object({
  game: z.string().min(1).max(200).optional(),
  category: z.enum(CLIP_CATEGORIES).optional(),
});
export type LibraryFilter = z.infer<typeof libraryFilterSchema>;

/**
 * How a search matches: `best` by its words (stemmed, so "jump" finds "jumped") and by what they
 * mean, fused into one ranking; `words` only the cuts whose title or transcript has the search in
 * it as typed, in any case, even inside a word ("bri" finds "bridge"), title matches first, then
 * the newest.
 */
export const LIBRARY_SEARCH_MODES = ['best', 'words'] as const;
export const librarySearchModeSchema = z.enum(LIBRARY_SEARCH_MODES);
export type LibrarySearchMode = z.infer<typeof librarySearchModeSchema>;

/** GET /api/library's query. */
export const libraryQuerySchema = libraryFilterSchema.extend({
  /** From 1. A page past the end has no cuts. */
  page: z.coerce.number().int().min(1).default(1),
  order: libraryOrderSchema.default('desc'),
  /**
   * Words to search the cuts' titles and what's said in them for, by both the words themselves and
   * what they mean. With it, the cuts come best match first (`order` and `page` are ignored), at
   * most LIBRARY_SEARCH_LIMIT of them.
   */
  q: z.string().trim().min(1).max(MAX_LIBRARY_SEARCH_LENGTH).optional(),
  /** How `q` matches; ignored without it. */
  mode: librarySearchModeSchema.default('best'),
});
export type LibraryQuery = z.input<typeof libraryQuerySchema>;

/**
 * Where a cut is in being indexed for search, which happens after it's ready and never holds it
 * up: `not_indexed` (nothing queued yet, e.g. a cut from before indexing), `transcribing`,
 * `indexing` (transcribed, being embedded), `ready`, or `failed` (either step, for good).
 */
export const CUT_INDEX_STATUSES = [
  'not_indexed',
  'transcribing',
  'indexing',
  'ready',
  'failed',
] as const;
export const cutIndexStatusSchema = z.enum(CUT_INDEX_STATUSES);
export type CutIndexStatus = z.infer<typeof cutIndexStatusSchema>;

/** A line of a cut's transcript, in milliseconds from the start of the cut. */
export const transcriptSegmentSchema = z.object({
  startMs: z.number(),
  endMs: z.number(),
  text: z.string(),
});
export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>;

/** Where a search's words were said in a cut: the line of its transcript that matches best. */
export const searchMatchSchema = z.object({
  text: z.string(),
  startMs: z.number(),
});
export type SearchMatch = z.infer<typeof searchMatchSchema>;

/** A cut as the library grid shows it. */
export const libraryCutSchema = z.object({
  cutId: z.string(),
  title: z.string(),
  category: z.enum(CLIP_CATEGORIES),
  game: z.string().nullable(),
  /** The recording PC's local time (no offset). */
  recordedAt: z.string().nullable(),
  durationSec: z.number().nullable(),
  visibility: cutVisibilitySchema,
  visibilityVersion: z.number().int(),
  /** Signed; the same URL all through its signing window, so browsers cache the image. */
  thumbnailUrl: z.string(),
  index: cutIndexStatusSchema,
  /**
   * In a search, the line of its transcript where the words were said. Null outside a search, and
   * for a cut that matched by its title or by meaning.
   */
  match: searchMatchSchema.nullable(),
});
export type LibraryCut = z.infer<typeof libraryCutSchema>;

/**
 * A page of the user's current cuts (not superseded), and how many match in all. A search has one
 * page, of up to LIBRARY_SEARCH_LIMIT.
 */
export const libraryPageSchema = z.object({
  total: z.number().int(),
  pageCount: z.number().int(),
  cuts: libraryCutSchema.array(),
});
export type LibraryPage = z.infer<typeof libraryPageSchema>;

/**
 * What the library can be narrowed to: every game the user has cuts of, by name, and every
 * category they have cuts in. Each count is of the cuts that also match the other filter, so a
 * game with none in the chosen category counts 0.
 */
export const libraryFiltersSchema = z.object({
  games: z.object({ game: z.string(), count: z.number().int() }).array(),
  categories: z
    .object({ category: z.enum(CLIP_CATEGORIES), count: z.number().int() })
    .array(),
});
export type LibraryFilters = z.infer<typeof libraryFiltersSchema>;

/** A cut's share page, as whoever's asking sees it. */
export const shareSchema = z.object({
  cutId: z.string(),
  title: z.string(),
  category: z.enum(CLIP_CATEGORIES),
  game: z.string().nullable(),
  recordedAt: z.string().nullable(),
  /** Who made it, as they chose to be shown; never their email. */
  displayName: z.string().nullable(),
  durationSec: z.number().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  /** The size of what link previews play (the embed), when it isn't the cut itself. */
  embed: z
    .object({ width: z.number().int(), height: z.number().int() })
    .nullable(),
  visibility: cutVisibilitySchema,
  visibilityVersion: z.number().int(),
  /** Its clip went through the pipeline again since, so it isn't in the library. */
  superseded: z.boolean(),
  isOwner: z.boolean(),
  videoUrl: z.string(),
  thumbnailUrl: z.string(),
});
export type Share = z.infer<typeof shareSchema>;

/** GET /api/cuts/:cutId/transcript: what's said in the owner's cut, once it's transcribed. */
export const cutTranscriptSchema = z.object({
  index: cutIndexStatusSchema,
  /** Null until it's transcribed; no segments when nobody speaks. */
  transcript: z
    .object({
      language: z.string().nullable(),
      segments: transcriptSegmentSchema.array(),
    })
    .nullable(),
});
export type CutTranscript = z.infer<typeof cutTranscriptSchema>;

/** PATCH /api/cuts/:cutId: what to change, at least one of them. */
export const updateCutSchema = z
  .object({
    title: z.string().trim().min(1).max(SEGMENT_LIMITS.maxTitleLength),
    visibility: cutVisibilitySchema,
  })
  .partial()
  .refine((body) => body.title !== undefined || body.visibility !== undefined, {
    message: 'Change the title, the visibility, or both',
  });
export type UpdateCut = z.infer<typeof updateCutSchema>;

/** A cut's files that have stable links: the cut, its embed (the cut itself without one) and thumbnail. */
export const CUT_FILES = ['video', 'embed', 'thumbnail'] as const;
export const cutFileSchema = z.enum(CUT_FILES);
export type CutFile = z.infer<typeof cutFileSchema>;
