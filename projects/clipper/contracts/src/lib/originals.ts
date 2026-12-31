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
 * Where a clip's original is, as GET /api/clips/:clipId has it: `processing` (still in the
 * pipeline, or being auto detected, so not to be cut yet), `ready` (still here, to be cut or to be
 * deleted without a cut), `cutting` (its cut by hand is being made) or `deleted` (gone, after its
 * cut or on its own). clipper-desktop reads it, so a new value needs a desktop that knows it.
 */
export const ORIGINAL_STATUSES = [
  'processing',
  'ready',
  'cutting',
  'deleted',
] as const;
export const originalStatusSchema = z.enum(ORIGINAL_STATUSES);
export type OriginalStatus = z.infer<typeof originalStatusSchema>;

/**
 * Where an original is, for the list of them and the editor: as ORIGINAL_STATUSES, and
 * `detecting` while auto detect looks for its moments (it can't be cut or deleted then).
 */
export const ORIGINAL_VIEW_STATUSES = [
  ...ORIGINAL_STATUSES,
  'detecting',
] as const;
export const originalViewStatusSchema = z.enum(ORIGINAL_VIEW_STATUSES);
export type OriginalViewStatus = z.infer<typeof originalViewStatusSchema>;

/**
 * Where an original's latest auto detect is: looking (`detecting`), `done` (with what it found,
 * maybe nothing) or `failed` (asking again tries again).
 */
export const DETECT_STATES = ['detecting', 'done', 'failed'] as const;
export const detectStateSchema = z.enum(DETECT_STATES);
export type DetectState = z.infer<typeof detectStateSchema>;

/** A moment auto detect found: a hint for the editor, which cuts nothing. */
export const suggestionSchema = z.object({
  /** Seconds into the original. */
  startSec: z.number(),
  endSec: z.number(),
  title: z.string(),
  category: z.enum(CLIP_CATEGORIES),
  /** 0 to 1: how sure the model is that it's worth posting. */
  confidence: z.number(),
  reasoning: z.string(),
});
export type Suggestion = z.infer<typeof suggestionSchema>;

/** An original's latest auto detect, with what it found once it's done. */
export const detectSchema = z.object({
  state: detectStateSchema,
  /** Why it failed, when it has; null otherwise. */
  error: z.string().nullable(),
  /** Why it found nothing, when it's done and found nothing; null otherwise. */
  notFoundReason: z.string().nullable(),
  /** In the order they happen; empty until it's done. */
  suggestions: suggestionSchema.array(),
});
export type Detect = z.infer<typeof detectSchema>;

/** An original as the list of them shows it. */
export const originalSchema = z.object({
  clipId: z.string(),
  game: z.string().nullable(),
  /** The recording PC's local time (no offset). */
  recordedAt: z.string().nullable(),
  durationSec: z.number(),
  sizeBytes: z.number().nullable(),
  /**
   * Signed: the frame the recorder uploaded with it, or its first AI cut's thumbnail.
   * Null when it has neither.
   */
  thumbnailUrl: z.string().nullable(),
  /** How many of the cuts the pipeline made of it are left. */
  aiCutCount: z.number().int(),
  status: originalViewStatusSchema,
  /** Where its latest auto detect is; null if it's never been asked for. */
  detectState: detectStateSchema.nullable(),
  /**
   * Whether it can be auto detected now. Each original is analyzed once, so not if the pipeline has
   * been over it, whatever that found, unless it failed or was cancelled.
   */
  canAutoDetect: z.boolean(),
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
  /** Its latest auto detect, with what it found; null if it's never been asked for. */
  detect: detectSchema.nullable(),
  aiCuts: z
    .object({
      cutId: z.string(),
      title: z.string(),
      /** Of the moment in the original, without the cut's padding. */
      startSec: z.number(),
      endSec: z.number(),
      /** Whether it's been kept: by its owner, by an edit of it, or by time. */
      kept: z.boolean(),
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
