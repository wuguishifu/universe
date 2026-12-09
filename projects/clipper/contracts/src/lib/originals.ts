import { z } from 'zod';

import { cutVisibilitySchema } from './library';
import { CLIP_CATEGORIES, SEGMENT_LIMITS } from './outcome';

/** How many originals a page of GET /api/originals holds. */
export const ORIGINALS_PAGE_SIZE = 48;

/** The shortest cut the editor makes. */
export const MIN_EDIT_SEC = 1;

/**
 * How far under MIN_EDIT_SEC a cut may measure and still count: an editor that puts the end a
 * second after the start can get 0.9999999999999999 back (1.9 - 0.9).
 */
export const EDIT_LENGTH_SLACK_SEC = 1e-6;

/** The most a thumbnail of an original can weigh. */
export const MAX_ORIGINAL_THUMBNAIL_BYTES = 5 * 1024 * 1024;

/** GET /api/originals's query. */
export const originalsQuerySchema = z.object({
  /** From 1. A page past the end has no originals. */
  page: z.coerce.number().int().min(1).default(1),
  game: z.string().min(1).max(200).optional(),
});
export type OriginalsQuery = z.input<typeof originalsQuerySchema>;

/**
 * What an 'edit' run keeps as its options: what the owner chose for the cut that the cut's
 * segment can't hold.
 */
export const editOptionsSchema = z.object({ visibility: cutVisibilitySchema });
export type EditOptions = z.infer<typeof editOptionsSchema>;

/** POST /api/originals/:clipId/edit: the one cut to make, in seconds into the original. */
export const createEditSchema = z
  .object({
    startSec: z.number().nonnegative(),
    endSec: z.number().positive(),
    title: z.string().trim().min(1).max(SEGMENT_LIMITS.maxTitleLength),
    category: z.enum(CLIP_CATEGORIES),
    visibility: cutVisibilitySchema,
  })
  .refine(
    (edit) =>
      edit.endSec - edit.startSec >= MIN_EDIT_SEC - EDIT_LENGTH_SLACK_SEC,
    { message: `A cut is at least ${MIN_EDIT_SEC}s long` },
  );
export type CreateEdit = z.infer<typeof createEditSchema>;

/**
 * Where an original's cut by hand is: being cut (until its cut is uploaded), failed (the original
 * is kept, and asking for the cut again retries it), or done.
 */
export const EDIT_STATES = ['cutting', 'failed', 'done'] as const;
export const editStateSchema = z.enum(EDIT_STATES);
export type EditState = z.infer<typeof editStateSchema>;

export const editSchema = z.object({
  state: editStateSchema,
  /** Why its latest attempt failed, when it has; null otherwise. */
  error: z.string().nullable(),
  /** The cut, once it's done. */
  cutId: z.string().nullable(),
  startSec: z.number(),
  endSec: z.number(),
  title: z.string(),
  category: z.enum(CLIP_CATEGORIES),
  visibility: cutVisibilitySchema,
});
export type Edit = z.infer<typeof editSchema>;

/**
 * Where an original is, for the editor: `processing` (still in the pipeline, so not to be cut
 * yet), `ready` (still here, to be cut or to be deleted without a cut), `cutting` (its cut by hand
 * is being made) or `deleted` (gone, after its cut or on its own).
 */
export const ORIGINAL_STATUSES = [
  'processing',
  'ready',
  'cutting',
  'deleted',
] as const;
export const originalStatusSchema = z.enum(ORIGINAL_STATUSES);
export type OriginalStatus = z.infer<typeof originalStatusSchema>;

/** An original as the list of them shows it. */
export const originalSchema = z.object({
  clipId: z.string(),
  game: z.string().nullable(),
  /** The recording PC's local time (no offset). */
  recordedAt: z.string().nullable(),
  durationSec: z.number(),
  sizeBytes: z.number().nullable(),
  /**
   * Signed: the frame the recorder uploaded with it, or its first current AI cut's thumbnail.
   * Null when it has neither.
   */
  thumbnailUrl: z.string().nullable(),
  /** How many current cuts the pipeline made of it. */
  aiCutCount: z.number().int(),
  status: originalStatusSchema,
  /** Its cut by hand, once one's been asked for. */
  edit: editSchema.nullable(),
});
export type Original = z.infer<typeof originalSchema>;

/**
 * An original as the editor shows it: with where the pipeline's cuts are in it, and what a new cut
 * starts as.
 */
export const originalDetailSchema = originalSchema.extend({
  /** The owner's setting for new cuts, which the editor's Public/Private starts at. */
  defaultVisibility: cutVisibilitySchema,
  aiCuts: z
    .object({
      cutId: z.string(),
      title: z.string(),
      /** Of the moment in the original, without the cut's padding. */
      startSec: z.number(),
      endSec: z.number(),
    })
    .array(),
});
export type OriginalDetail = z.infer<typeof originalDetailSchema>;

/** A page of the user's originals that are still uploaded, newest recording first. */
export const originalsPageSchema = z.object({
  total: z.number().int(),
  pageCount: z.number().int(),
  originals: originalSchema.array(),
});
export type OriginalsPage = z.infer<typeof originalsPageSchema>;

/** The games the user has originals of, by name, each with how many. */
export const originalGamesSchema = z.object({
  games: z.object({ game: z.string(), count: z.number().int() }).array(),
});
export type OriginalGames = z.infer<typeof originalGamesSchema>;

/** GET /api/originals/:clipId/url: a URL to play the original from, or with `download`, save it. */
export const originalUrlQuerySchema = z.object({
  download: z.stringbool().default(false),
});

export const originalUrlSchema = z.object({
  url: z.string(),
  expiresInSec: z.number().int(),
});
export type OriginalUrl = z.infer<typeof originalUrlSchema>;

/** POST /api/clips/:clipId/thumbnail: the JPEG's size, which the URL is signed for. */
export const signThumbnailSchema = z.object({
  sizeBytes: z.number().int().positive().max(MAX_ORIGINAL_THUMBNAIL_BYTES),
});
export type SignThumbnail = z.infer<typeof signThumbnailSchema>;

export const signedThumbnailSchema = z.object({
  /** PUT the JPEG's bytes here, with `headers`. */
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  expiresInSec: z.number().int(),
});
export type SignedThumbnail = z.infer<typeof signedThumbnailSchema>;
