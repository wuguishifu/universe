// Only type imports and node: modules, so the spec can run this file on Node's type stripping.
import { createHash } from 'node:crypto';

import type { CutIndexStatus } from '@projects/clipper-contracts';

/**
 * Goes up when transcribing changes (the prompt, the options), so `index-cuts` transcribes every
 * cut again.
 */
export const TRANSCRIPT_VERSION = 1;

/** What a cut's embedded text is made of. */
export type IndexDocumentParts = {
  game: string | null;
  title: string;
  /** The analysis's reasoning: what happens in the cut, which nobody may say out loud. */
  reasoning: string;
  /** Empty when nobody speaks. */
  transcript: string;
};

/** Whisper's prompt: the game's name helps it with the game's own words. */
export function transcriptionPrompt(game: string | null): string | undefined {
  return game ? `${game} gameplay.` : undefined;
}

/**
 * The text a cut is embedded as. Never empty (it always has a title), which the embeddings worker
 * requires. Changing it makes every cut's hash change, so `index-cuts` embeds them all again.
 */
export function indexDocument({
  game,
  title,
  reasoning,
  transcript,
}: IndexDocumentParts): string {
  const spoken = transcript.trim();
  return [
    game && `Game: ${game}`,
    `Title: ${title}`,
    reasoning.trim() && `What happens: ${reasoning.trim()}`,
    spoken ? `Transcript: ${spoken}` : 'Transcript: (nobody speaks)',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Saved with the vector; when the cut's text hashes to something else, the vector is stale. */
export function hashDocument(document: string): string {
  return createHash('sha256').update(document).digest('hex');
}

/** The ID of a transcription pipe's jobs (each in its own queue). */
export function transcriptJobId(cutId: string, attempt: number): string {
  return `${cutId}-transcript-${attempt}`;
}

/** The ID of an embedding pipe's jobs (each in its own queue). */
export function embedJobId(cutId: string, attempt: number): string {
  return `${cutId}-embed-${attempt}`;
}

/** What `indexStatus` reads: a cut's transcript row (null without one) and its vector. */
export type IndexState = {
  transcript: {
    queuedAt: Date | null;
    failedAt: Date | null;
    text: string | null;
    embedQueuedAt: Date | null;
    embedFailedAt: Date | null;
  } | null;
  /** Whether it has a vector from the model searches use. */
  embedded: boolean;
};

/**
 * Where a cut is in being indexed. Whether its vector is stale isn't checked: a rename queues a
 * new embedding, so the cut shows as indexing until that's saved.
 *
 * A failed transcription counts only for a cut with no transcript. One that was transcribed before
 * (e.g. its transcription again after a TRANSCRIPT_VERSION bump failed) keeps that transcript and
 * its vector, so it's still searchable and shows as its embedding is; `index-cuts` still finds the
 * failure and transcribes it again.
 */
export function indexStatus({
  transcript,
  embedded,
}: IndexState): CutIndexStatus {
  if (!transcript) return 'not_indexed';
  if (transcript.queuedAt) return 'transcribing';
  if (transcript.text === null) {
    return transcript.failedAt ? 'failed' : 'not_indexed';
  }
  if (transcript.embedQueuedAt) return 'indexing';
  if (transcript.embedFailedAt) return 'failed';
  return embedded ? 'ready' : 'not_indexed';
}
