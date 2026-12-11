import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  doublePrecision,
  halfvec,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Clipper's recordings and what it made of them, owned by clipper-service. Users live in Convex
 * (Convex Auth), so `user_id` is a Convex user ID with no foreign key. The enums' values match the
 * zod enums in `@projects/clipper-contracts`, which clipper-service checks at compile time.
 */
export const clipperPgSchema = pgSchema('clipper');

/** Where a recording is in the pipeline. The last four are final. */
export const CLIPPER_PIPELINE_STAGES = [
  'proxying',
  'analyzing',
  'awaiting_original',
  'cutting',
  'ready',
  'nothing_found',
  'failed',
  'cancelled',
] as const;
export const clipperPipelineStage = clipperPgSchema.enum(
  'pipeline_stage',
  CLIPPER_PIPELINE_STAGES,
);

/** Who made a clip's proxy: the recorder that uploaded it, or the pipeline's ffmpeg step. */
export const CLIPPER_PROXY_SOURCES = ['desktop', 'ffmpeg'] as const;
export const clipperProxySource = clipperPgSchema.enum(
  'proxy_source',
  CLIPPER_PROXY_SOURCES,
);

/**
 * 'auto' runs are the pipeline's, one per set of options; 'manual' ones rerun a run's clips; an
 * 'edit' run is one owner's cut, made by hand from one original in the editor; a 'detect' run is
 * one owner's ask, from the editor, for where the moments in an original are, without cutting
 * them.
 */
export const CLIPPER_RUN_SOURCES = [
  'manual',
  'auto',
  'edit',
  'detect',
] as const;
export const clipperRunSource = clipperPgSchema.enum(
  'run_source',
  CLIPPER_RUN_SOURCES,
);

export const CLIPPER_CLIP_JOB_STATES = [
  'queued',
  'processing',
  'done',
  'failed',
  'cancelled',
] as const;
export const clipperClipJobState = clipperPgSchema.enum(
  'clip_job_state',
  CLIPPER_CLIP_JOB_STATES,
);

export const CLIPPER_OUTCOMES = ['found', 'not_found'] as const;
export const clipperOutcome = clipperPgSchema.enum('outcome', CLIPPER_OUTCOMES);

export const CLIPPER_CATEGORIES = [
  'funny',
  'clutch',
  'skill',
  'fail',
  'chaos',
  'other',
] as const;
export const clipperCategory = clipperPgSchema.enum(
  'category',
  CLIPPER_CATEGORIES,
);

/** Who can open a cut's share page: only its owner, or anyone with the link. */
export const CLIPPER_VISIBILITIES = ['private', 'public'] as const;
export const clipperVisibility = clipperPgSchema.enum(
  'visibility',
  CLIPPER_VISIBILITIES,
);

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
/**
 * Time-ordered UUIDs, so IDs sort by creation and index well. `clipper.uuidv7()` is defined in the
 * schema's first migration (0012_clipper.sql) rather than using the one Postgres 18 has built in,
 * so the schema works on older servers too.
 */
const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`clipper.uuidv7()`);

/**
 * A recording: its original, uploaded as a multipart upload, and its proxy. Clips from before
 * originals were uploaded have only a proxy. The pipeline columns are its latest time through
 * the pipeline (`pipeline_clip_job_id`'s), unset for clips only ever in manual runs.
 *
 * Its owner can cut it by hand once (`edit_clip_job_id`), and ask where its moments are first
 * (`detect_clip_job_id`, the latest ask). Once that cut is uploaded, or when the
 * owner deletes the original without one, the original, its proxy and its thumbnail are deleted
 * and `raw_deleted_at` is set; the clip and its cuts stay.
 */
export const clipperClips = clipperPgSchema.table(
  'clips',
  {
    id: id(),
    userId: text('user_id').notNull(),
    durationSec: doublePrecision('duration_sec').notNull(),
    /** Where the original was on the machine that recorded it, when it was last submitted. */
    originalPath: text('original_path').notNull(),
    game: text('game'),
    /** In the recording PC's local time, which has no offset. */
    recordedAt: timestamp('recorded_at', { precision: 3, mode: 'string' }),
    /** The original's CRC64-NVME, base64 (S3's x-amz-checksum-crc64nvme). */
    checksumCrc64nvme: text('checksum_crc64nvme'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    /** The original, once its upload is complete. */
    rawBucket: text('raw_bucket'),
    rawKey: text('raw_key'),
    rawSizeBytes: bigint('raw_size_bytes', { mode: 'number' }),
    proxyBucket: text('proxy_bucket'),
    proxyKey: text('proxy_key'),
    /**
     * Who made the proxy at `proxy_key`: set once a recorder's upload passes its checks, or when
     * the pipeline queues its ffmpeg step. Null while there's none to trust.
     */
    proxySource: clipperProxySource('proxy_source'),
    /** The spec version a recorder's proxy was made to (PROXY_SPEC_VERSION). */
    proxyVersion: integer('proxy_version'),
    /** A recorder's proxy's duration, as probed, to check against the original once it's here. */
    proxyDurationSec: doublePrecision('proxy_duration_sec'),
    /**
     * The original's length as ffprobe read it, for a clip with its recorder's proxy: checked
     * against the length the recorder gave, once.
     */
    originalDurationSec: doublePrecision('original_duration_sec'),
    /** A frame of the original, which the recorder uploads with it, for the list of originals. */
    thumbnailBucket: text('thumbnail_bucket'),
    thumbnailKey: text('thumbnail_key'),
    /** When the original, proxy and thumbnail were deleted, after a cut by hand or on their own. */
    rawDeletedAt: timestamp('raw_deleted_at', { withTimezone: true }),
    /** S3's ID for the original's multipart upload, while it's going. */
    uploadId: text('upload_id'),
    uploadStartedAt: timestamp('upload_started_at', { withTimezone: true }),
    pipelineClipJobId: uuid('pipeline_clip_job_id').references(
      (): AnyPgColumn => clipperClipJobs.id,
    ),
    pipelineStage: clipperPipelineStage('pipeline_stage'),
    /** The stage it failed in, when `pipeline_stage` is 'failed'. */
    pipelineFailedStage: clipperPipelineStage('pipeline_failed_stage'),
    pipelineError: text('pipeline_error'),
    pipelineUpdatedAt: timestamp('pipeline_updated_at', {
      withTimezone: true,
    }),
    /** The owner's cut by hand: its clip job, in its own 'edit' run. */
    editClipJobId: uuid('edit_clip_job_id').references(
      (): AnyPgColumn => clipperClipJobs.id,
    ),
    /** The latest auto detect: its clip job, in its own 'detect' run, whose segments are hints. */
    detectClipJobId: uuid('detect_clip_job_id').references(
      (): AnyPgColumn => clipperClipJobs.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    // How an upload of the same file finds its clip. Clips without a checksum never match.
    unique('clips_user_id_checksum_size_unique').on(
      table.userId,
      table.checksumCrc64nvme,
      table.sizeBytes,
    ),
    index('clips_user_id_recorded_at_idx').on(table.userId, table.recordedAt),
    index('clips_user_id_created_at_idx').on(table.userId, table.createdAt),
  ],
);

/** A batch of clips analyzed with the same options. Its status and totals come from its clip jobs. */
export const clipperRuns = clipperPgSchema.table(
  'runs',
  {
    id: id(),
    label: text('label'),
    source: clipperRunSource('source').notNull(),
    /**
     * RunOptions with every default filled in, so runs can be compared on any option. An 'edit'
     * run's are its EditOptions instead: what its owner chose for the cut.
     */
    options: jsonb('options').$type<Record<string, unknown>>().notNull(),
    /** clipper-service's PROMPT_VERSION when the run was created. */
    promptVersion: integer('prompt_version').notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index('runs_source_created_at_idx').on(table.source, table.createdAt),
  ],
);

/** One clip analyzed in one run. Its usage and cost are its attempts'. */
export const clipperClipJobs = clipperPgSchema.table(
  'clip_jobs',
  {
    id: id(),
    runId: uuid('run_id')
      .notNull()
      .references(() => clipperRuns.id),
    clipId: uuid('clip_id')
      .notNull()
      .references(() => clipperClips.id),
    state: clipperClipJobState('state').notNull().default('queued'),
    /** When state is 'done'. */
    outcome: clipperOutcome('outcome'),
    /** Gemini's reason, when it found nothing. */
    notFoundReason: text('not_found_reason'),
    /** The last attempt's error, while retrying or once 'failed'. */
    error: text('error'),
    /** When the latest attempt started. */
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    unique('clip_jobs_run_id_clip_id_unique').on(table.runId, table.clipId),
    index('clip_jobs_run_id_state_idx').on(table.runId, table.state),
    index('clip_jobs_clip_id_idx').on(table.clipId),
    index('clip_jobs_state_started_at_idx').on(table.state, table.startedAt),
  ],
);

/**
 * Every attempt at a clip job, with what its Gemini calls cost: the ledger runs' spend and the
 * daily spend cap add up. An attempt that was charged but failed still counts.
 */
export const clipperClipJobAttempts = clipperPgSchema.table(
  'clip_job_attempts',
  {
    id: id(),
    clipJobId: uuid('clip_job_id')
      .notNull()
      .references(() => clipperClipJobs.id),
    /** From 1. */
    attempt: integer('attempt').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    audioInputTokens: integer('audio_input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    thinkingTokens: integer('thinking_tokens').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 14, scale: 8, mode: 'number' })
      .notNull()
      .default(0),
    /** From starting to the answer, for the attempt that finished the clip job. */
    latencyMs: integer('latency_ms'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    unique('clip_job_attempts_clip_job_id_attempt_unique').on(
      table.clipJobId,
      table.attempt,
    ),
    index('clip_job_attempts_finished_at_idx').on(table.finishedAt),
  ],
);

/** A moment a clip job found, in the order they happen. */
export const clipperSegments = clipperPgSchema.table(
  'segments',
  {
    id: id(),
    clipJobId: uuid('clip_job_id')
      .notNull()
      .references(() => clipperClipJobs.id),
    /** Its place in the clip job's outcome, from 0. */
    index: integer('index').notNull(),
    /** Seconds into the original. */
    startSec: doublePrecision('start_sec').notNull(),
    endSec: doublePrecision('end_sec').notNull(),
    title: text('title').notNull(),
    category: clipperCategory('category').notNull(),
    /** 0 to 1: how sure the model is that this is worth posting. */
    confidence: doublePrecision('confidence').notNull(),
    reasoning: text('reasoning').notNull(),
  },
  (table) => [
    unique('segments_clip_job_id_index_unique').on(
      table.clipJobId,
      table.index,
    ),
  ],
);

/**
 * A segment cut out of the original, with its share page (`/clips/<id>`). A clip's current cuts are
 * its latest finished pipeline clip job's; a newer one supersedes them, but they stay, so links to
 * them keep working.
 */
export const clipperCuts = clipperPgSchema.table(
  'cuts',
  {
    id: id(),
    segmentId: uuid('segment_id')
      .notNull()
      .references(() => clipperSegments.id),
    clipId: uuid('clip_id')
      .notNull()
      .references(() => clipperClips.id),
    /** Starts as the segment's; its owner can rename it. */
    title: text('title').notNull(),
    videoBucket: text('video_bucket').notNull(),
    videoKey: text('video_key').notNull(),
    thumbnailBucket: text('thumbnail_bucket').notNull(),
    thumbnailKey: text('thumbnail_key').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    durationSec: doublePrecision('duration_sec'),
    width: integer('width'),
    height: integer('height'),
    /**
     * The small copy link previews play, since Discord struggles to load the cut itself. Unset
     * when it wasn't made or its size couldn't be probed: previews play the cut instead.
     */
    embedBucket: text('embed_bucket'),
    embedKey: text('embed_key'),
    embedSizeBytes: bigint('embed_size_bytes', { mode: 'number' }),
    embedWidth: integer('embed_width'),
    embedHeight: integer('embed_height'),
    visibility: clipperVisibility('visibility').notNull(),
    /**
     * Goes up whenever visibility changes. Share links carry it (`?v=`), so a link copied after a
     * change is one Discord hasn't cached a preview of.
     */
    visibilityVersion: integer('visibility_version').notNull().default(0),
    /** When a newer clip job's cuts replaced these. */
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    unique('cuts_segment_id_unique').on(table.segmentId),
    index('cuts_clip_id_idx').on(table.clipId),
    index('cuts_current_clip_id_idx')
      .on(table.clipId)
      .where(sql`${table.supersededAt} IS NULL`),
  ],
);

/**
 * A user's clipper settings. A user without a row has the defaults: private cuts, no uploads, no
 * AI clips, indexing on (DEFAULT_CLIPPER_SETTINGS in `@projects/clipper-contracts`).
 */
export const clipperSettings = clipperPgSchema.table('settings', {
  userId: text('user_id').primaryKey(),
  /** What their new cuts start as. */
  defaultCutVisibility: clipperVisibility('default_cut_visibility').notNull(),
  /** Whether clipper-desktop uploads their clips as they're saved. */
  uploads: boolean('uploads').notNull().default(false),
  /**
   * Whether their uploaded originals go through the pipeline, which cuts clips with Gemini. Only
   * with `uploads` on.
   */
  aiClips: boolean('ai_clips').notNull().default(false),
  /** Whether their new cuts are transcribed and embedded for search. */
  indexing: boolean('indexing').notNull().default(true),
});

/** A transcript's segment or word, with its times in milliseconds from the start of the cut. */
export type ClipperTranscriptSpan = {
  startMs: number;
  endMs: number;
  text: string;
};

/**
 * A cut's transcript, and where indexing it for search is. Indexing comes after a cut is ready and
 * never holds it up: finalize queues a transcription, then storing it queues an embedding. A row
 * is made when the first transcription is queued, so a cut without one hasn't been indexed.
 *
 * Every time something is queued its attempt goes up and is part of the jobs' IDs, so asking again
 * makes new jobs rather than finding the finished or failed ones in Redis. A result for an attempt
 * that isn't the latest is dropped.
 */
export const clipperCutTranscripts = clipperPgSchema.table('cut_transcripts', {
  cutId: uuid('cut_id')
    .primaryKey()
    .references(() => clipperCuts.id),
  /** The latest transcription queued; its jobs' IDs end with it. */
  attempt: integer('attempt').notNull().default(0),
  /** While a transcription is queued. */
  queuedAt: timestamp('queued_at', { withTimezone: true }),
  /** When the latest transcription failed for good, and why. */
  failedAt: timestamp('failed_at', { withTimezone: true }),
  error: text('error'),
  /** clipper-service's TRANSCRIPT_VERSION when this was transcribed; a lower one is stale. */
  version: integer('version'),
  model: text('model'),
  language: text('language'),
  /** Unset until the first transcription is stored. Empty when nobody speaks. */
  text: text('text'),
  segments: jsonb('segments').$type<ClipperTranscriptSpan[]>(),
  words: jsonb('words').$type<ClipperTranscriptSpan[]>(),
  transcribedAt: timestamp('transcribed_at', { withTimezone: true }),
  /** The latest embedding queued; its jobs' IDs end with it. */
  embedAttempt: integer('embed_attempt').notNull().default(0),
  /** While an embedding is queued, and the hash of the text it embeds. */
  embedQueuedAt: timestamp('embed_queued_at', { withTimezone: true }),
  embedQueuedHash: text('embed_queued_hash'),
  /** When the latest embedding failed for good, and why. */
  embedFailedAt: timestamp('embed_failed_at', { withTimezone: true }),
  embedError: text('embed_error'),
  createdAt: createdAt(),
});

/** Every cut_embeddings vector has this many dimensions; another size needs a migration. */
export const CLIPPER_EMBEDDING_DIMENSIONS = 1024;

/**
 * A cut's vector for semantic search, one per model, since vectors from different models can't be
 * compared. It embeds a text made of the cut's game, title, what the analysis saw and its
 * transcript. There's no HNSW index: a user's few thousand cuts are searched exactly, which is
 * fast at that size and never misses a match the way a filtered approximate search can.
 */
export const clipperCutEmbeddings = clipperPgSchema.table(
  'cut_embeddings',
  {
    cutId: uuid('cut_id')
      .notNull()
      .references(() => clipperCuts.id),
    model: text('model').notNull(),
    /** The embedded text's hash; when the cut's text hashes to something else, this is stale. */
    inputHash: text('input_hash').notNull(),
    embedding: halfvec('embedding', {
      dimensions: CLIPPER_EMBEDDING_DIMENSIONS,
    }).notNull(),
    tokens: integer('tokens').notNull(),
    truncated: boolean('truncated').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.cutId, table.model] })],
);
