import { type Job, type JobsOptions } from 'bullmq';
import { z } from 'zod';

import {
  type QueueConfig,
  type UniverseJobData,
  type UniverseQueue,
} from '@libs/queue';

/** Redis key prefix for every jankbot queue. gateway and core must agree on it to see the same jobs. */
export const JANKBOT_QUEUE_PREFIX = 'jankbot-queue';

/** Discord sends 20ms Opus frames. */
export const OPUS_FRAME_MS = 20;

/** Interaction tokens expire 15 minutes after the interaction is created; replying after that fails. */
export const INTERACTION_TOKEN_TTL_MS = 15 * 60 * 1000;

/** What it takes to answer a `/clip` once it's ready: its interaction, from the interactions queue. */
export const clipReplySchema = z.object({
  interactionId: z.string(),
  applicationId: z.string(),
  token: z.string(),
  receivedAt: z.number(),
});

const commandOptionValue = z.union([z.string(), z.number(), z.boolean()]);

export const JANKBOT_QUEUE_CONFIG = {
  /** gateway → core: audio captured from a voice channel, to be transcribed. */
  utterances: {
    queueName: 'utterances',
    jobName: 'process-utterance',
    jobSchema: z.object({
      /** Also the transcription flow's idempotency key, so a retried job never transcribes twice. */
      utteranceId: z.uuid(),
      /** The voice session it was captured in: from when the bot joins a channel until it leaves. */
      sessionId: z.uuid(),
      /**
       * Epoch ms when the session started, which files the utterance in S3. Missing for sessions
       * the gateway stored before it recorded start times.
       */
      sessionStartedAt: z.number().optional(),
      guildId: z.string(),
      channelId: z.string(),
      userId: z.string(),
      /** Epoch ms when the user started speaking. */
      startedAt: z.number(),
      /**
       * Raw Opus packets (base64) as received from Discord: 48kHz stereo, OPUS_FRAME_MS each.
       * Compressed Opus keeps Redis payloads small (~50KB per 10s).
       */
      opusPackets: z.array(z.string()),
    }),
  },
  /**
   * core → core: an utterance whose transcription is done. Added by core as the parent of a
   * transcription-worker job (a BullMQ flow), so it runs once the transcript is ready.
   */
  transcribedUtterances: {
    queueName: 'transcribed-utterances',
    jobName: 'process-transcribed-utterance',
    jobSchema: z.object({
      utteranceId: z.uuid(),
      sessionId: z.uuid(),
      guildId: z.string(),
      channelId: z.string(),
      userId: z.string(),
      /** Epoch ms when the user started speaking. */
      startedAt: z.number(),
      /** Epoch ms when core queued the transcription. */
      queuedAt: z.number(),
      /** How much of the utterance was above the loudness threshold. */
      loudMs: z.number(),
    }),
  },
  /**
   * gateway → core: a slash command the gateway has already deferred. core answers it by editing
   * the deferred reply through the interaction webhook, which needs no gateway connection.
   */
  interactions: {
    queueName: 'interactions',
    jobName: 'process-interaction',
    jobSchema: z.object({
      interactionId: z.string(),
      applicationId: z.string(),
      /** Interaction webhook token; valid for INTERACTION_TOKEN_TTL_MS after receivedAt. */
      token: z.string(),
      /** Epoch ms when Discord created the interaction. */
      receivedAt: z.number(),
      guildId: z.string().nullable(),
      channelId: z.string().nullable(),
      userId: z.string(),
      /** The caller's voice channel when the command was run, from the gateway's cache. */
      voiceChannelId: z.string().nullable(),
      commandName: z.string(),
      subcommandGroup: z.string().nullable(),
      subcommand: z.string().nullable(),
      /** The leaf options by name. User, channel and role options are their IDs. */
      options: z.record(z.string(), commandOptionValue),
    }),
  },
  /**
   * gateway → stitcher: a voice session that ended, whose recordings of tracked phrases get
   * compiled into one audio file per phrase. Added with the session ID as its job ID, so ending a
   * session twice queues it once.
   */
  stitchSessions: {
    queueName: 'stitch-sessions',
    jobName: 'stitch-session',
    jobSchema: z.object({
      sessionId: z.uuid(),
      guildId: z.string(),
      /** The channel the session ended in. */
      channelId: z.string(),
      /**
       * Epoch ms when the session started. Missing for sessions the gateway stored before it
       * recorded start times, and for jobs queued before this field existed.
       */
      startedAt: z.number().optional(),
      /** Epoch ms when the session ended. */
      endedAt: z.number(),
    }),
  },
  /**
   * gateway → stitcher: audio from a voice channel's last few seconds (`/clip`), to be mixed into
   * one file. The first step of a pipe that ends with deliverClips.
   */
  clips: {
    queueName: 'clips',
    jobName: 'build-clip',
    jobSchema: z.object({
      interactionId: z.string(),
      guildId: z.string(),
      channelId: z.string(),
      /** Epoch ms of the part of the channel's audio being clipped. */
      startsAt: z.number(),
      endsAt: z.number(),
      speakers: z.array(
        z.object({
          userId: z.string(),
          /**
           * Raw Opus packets (base64) as received from Discord, like an utterance's, each with when
           * it arrived in ms after startsAt. In the order they arrived.
           */
          packets: z.array(z.tuple([z.number(), z.string()])),
        }),
      ),
    }),
    resultsSchema: z.object({
      /** Where the clip is in the recordings bucket. */
      s3Key: z.string(),
      durationMs: z.number(),
    }),
  },
  /** core → Discord: replies to `/clip` with the clip, once the stitcher has made it (or failed to). */
  deliverClips: {
    queueName: 'deliver-clips',
    jobName: 'deliver-clip',
    jobSchema: z.object({
      ...clipReplySchema.shape,
      guildId: z.string(),
      channelId: z.string(),
      startsAt: z.number(),
      endsAt: z.number(),
    }),
  },
} satisfies Record<string, QueueConfig>;

export type JankbotQueueConfig = typeof JANKBOT_QUEUE_CONFIG;
export type JankbotQueueKey = keyof JankbotQueueConfig;
export type JankbotJobData<T extends JankbotQueueKey> = UniverseJobData<
  JankbotQueueConfig,
  T
>;
export type JankbotQueue<T extends JankbotQueueKey> = UniverseQueue<
  JankbotQueueConfig,
  T
>;
export type JankbotQueueJob<T extends JankbotQueueKey> = Job<JankbotJobData<T>>;

/**
 * Job defaults are set by whichever side adds the job, but both register the queue with them.
 * Jobs added through a flow don't get a queue's defaults, so core passes them explicitly there.
 */
export const JANKBOT_JOB_OPTIONS = {
  // Retries cover Redis or Convex being briefly unreachable. The transcription flow is keyed by
  // utteranceId, so a retry never queues a second transcription.
  utterances: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 5 * 60, count: 1000 },
    removeOnFail: { age: 30 * 60, count: 1000 },
  },
  // Retries cover Convex being briefly unreachable, and reuse the stored transcript rather than
  // transcribing again. In the rare case that the Convex mutation succeeded but its response was
  // lost, the utterance counts twice.
  transcribedUtterances: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 5 * 60, count: 1000 },
    removeOnFail: { age: 30 * 60, count: 1000 },
  },
  // The delay lets the session's last utterances reach the queues the stitcher checks for
  // unfinished work. Retries cover S3 or Postgres being briefly unreachable; a retry redoes the
  // whole session and overwrites the same files.
  stitchSessions: {
    delay: 30_000,
    attempts: 3,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Someone is watching a "thinking..." message, so retry quickly. Jobs hold all of a clip's audio
  // (up to ~1MB per person speaking), so they don't outlive their use.
  clips: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1_000 },
    removeOnComplete: true,
    removeOnFail: { age: 5 * 60, count: 20 },
  },
  // As with interactions.
  deliverClips: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1_000 },
    removeOnComplete: { age: 5 * 60, count: 1000 },
    removeOnFail: { age: 30 * 60, count: 1000 },
  },
  // Someone is watching a "thinking..." message, so retry quickly and give up well inside the token's lifetime.
  interactions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1_000 },
    removeOnComplete: { age: 5 * 60, count: 1000 },
    removeOnFail: { age: 30 * 60, count: 1000 },
  },
} satisfies Record<JankbotQueueKey, JobsOptions>;
