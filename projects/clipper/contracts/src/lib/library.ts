import { z } from 'zod';

import { CLIP_CATEGORIES, SEGMENT_LIMITS } from './outcome';

/** Who can open a cut's share page and play it: only its owner, or anyone with the link. */
export const CUT_VISIBILITIES = ['private', 'public'] as const;
export const cutVisibilitySchema = z.enum(CUT_VISIBILITIES);
export type CutVisibility = z.infer<typeof cutVisibilitySchema>;

/** How many cuts a page of the library holds. */
export const LIBRARY_PAGE_SIZE = 48;

/** How many cuts a search returns, best first. A search has one page. */
export const LIBRARY_SEARCH_LIMIT = 15;

/** The longest search the library takes. */
export const MAX_LIBRARY_SEARCH_LENGTH = 200;

/** The longest description of a cut its owner can write; clipper-service cuts its own to the same. */
export const MAX_CUT_DESCRIPTION_LENGTH = 2000;

/**
 * How well a cut matches a search, for whoever's searching to judge: a search returns its best
 * matches however weak they are.
 */
export const SEARCH_MATCHES = ['strong', 'good', 'possible'] as const;
export const searchMatchSchema = z.enum(SEARCH_MATCHES);
export type SearchMatch = z.infer<typeof searchMatchSchema>;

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
 * How long an AI cut its owner hasn't kept or deleted stays new. After it, it's kept.
 */
export const AUTO_KEEP_DAYS = 7;

/** Narrows the user's own library to what's new too, which only its owner is told. */
export const ownLibraryFilterSchema = libraryFilterSchema.extend({
  /** Only the AI cuts they haven't kept yet. */
  isNew: z.stringbool().optional(),
});
export type OwnLibraryFilter = z.input<typeof ownLibraryFilterSchema>;

/** The query of a page of cuts. */
export const libraryQuerySchema = libraryFilterSchema.extend({
  /** From 1. A page past the end has no cuts. */
  page: z.coerce.number().int().min(1).default(1),
  order: libraryOrderSchema.default('desc'),
  /**
   * What to search the cuts for: text in their titles, and in the user's own library, words and
   * meaning in what's described as happening in them. With it, the cuts come best match first (`order` and `page` are ignored),
   * at most LIBRARY_SEARCH_LIMIT of them.
   */
  q: z.string().trim().min(1).max(MAX_LIBRARY_SEARCH_LENGTH).optional(),
});
export type LibraryQuery = z.input<typeof libraryQuerySchema>;

/** GET /api/library's query. */
export const ownLibraryQuerySchema = libraryQuerySchema.extend(
  ownLibraryFilterSchema.pick({ isNew: true }).shape,
);
export type OwnLibraryQuery = z.input<typeof ownLibraryQuerySchema>;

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
  /** An AI cut its owner hasn't kept yet. Always false in anyone else's library. */
  isNew: z.boolean(),
  /** Signed; the same URL all through its signing window, so browsers cache the image. */
  thumbnailUrl: z.string(),
  /** How well it matches the search; null when there isn't one. */
  match: searchMatchSchema.nullable(),
  /**
   * Always `ready`, and nothing here reads it. Installed clipper-desktops up to 1.6.5 do, and their
   * library doesn't render without it.
   */
  index: z.literal('ready'),
});
export type LibraryCut = z.infer<typeof libraryCutSchema>;

/**
 * A page of the user's cuts, and how many match in all. A search has one page, of up to
 * LIBRARY_SEARCH_LIMIT.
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

/**
 * Where the original a cut was made from is, while there's one to open or delete. It can't be
 * deleted unless it's `ready`. Values as OriginalViewStatus has them (originals.ts).
 */
export const SHARE_ORIGINAL_STATUSES = [
  'processing',
  'detecting',
  'cutting',
  'ready',
] as const;

/** The original a cut was made from, as the cut's owner sees it. */
export const shareOriginalSchema = z.object({
  clipId: z.string(),
  status: z.enum(SHARE_ORIGINAL_STATUSES),
  /** How many other cuts the pipeline made of it are left. */
  otherCutCount: z.number().int(),
});
export type ShareOriginal = z.infer<typeof shareOriginalSchema>;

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
  isOwner: z.boolean(),
  /**
   * When a new AI cut is kept, unless its owner keeps or deletes it first. Null once it's kept, and
   * for anyone else.
   */
  autoKeepAt: z.iso.datetime().nullable(),
  /**
   * What happens in it, which search matches: written by AI, or its owner. Only its owner gets it,
   * since it can quote voice chat. Null for anyone else, or until there is one.
   */
  description: z.string().nullable(),
  /**
   * The original it was cut from. Null once that's gone, and for anyone but the cut's owner. A
   * clipper-service older than the app reading this leaves it out.
   */
  original: shareOriginalSchema.nullish(),
  videoUrl: z.string(),
  thumbnailUrl: z.string(),
});
export type Share = z.infer<typeof shareSchema>;

/** PATCH /api/cuts/:cutId: what to change, at least one of them. */
export const updateCutSchema = z
  .object({
    title: z.string().trim().min(1).max(SEGMENT_LIMITS.maxTitleLength),
    visibility: cutVisibilitySchema,
    /** Replaces the AI's, for good: the cut is never described again. */
    description: z.string().trim().min(1).max(MAX_CUT_DESCRIPTION_LENGTH),
  })
  .partial()
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Change the title, the visibility or the description',
  });
export type UpdateCut = z.infer<typeof updateCutSchema>;

/** A cut's files that have stable links: the cut, its embed (the cut itself without one) and thumbnail. */
export const CUT_FILES = ['video', 'embed', 'thumbnail'] as const;
export const cutFileSchema = z.enum(CUT_FILES);
export type CutFile = z.infer<typeof cutFileSchema>;
