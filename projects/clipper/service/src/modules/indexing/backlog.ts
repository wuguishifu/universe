// Only type imports, so the spec can run this file on Node's type stripping.
import type { BacklogCut } from '../../store/index.store';

export type TranscribeReason = 'missing' | 'failed' | 'stale' | 'requeued';
export type EmbedReason = 'missing' | 'failed' | 'stale' | 'requeued';

export type BacklogPlan = {
  /** Cuts to transcribe (which embeds them too), oldest first. */
  transcribe: string[];
  /** Transcribed cuts whose vector is missing, failed or stale, to embed again. */
  embed: string[];
  counts: {
    transcribe: Record<TranscribeReason, number>;
    embed: Record<EmbedReason, number>;
    /** Queued and left alone, since `requeue` wasn't asked for. */
    inProgress: number;
    ready: number;
  };
};

/**
 * Works out what `index-cuts` queues. A transcript needs doing if there's none, it failed, or it's
 * from before `transcriptVersion`; a vector if there's none from the search model, it failed, or
 * the cut's text has changed since. Something already queued is left alone unless `requeue`
 * (for jobs that were lost). `limit` caps how many cuts are queued, transcriptions first.
 */
export function planBacklog(
  cuts: BacklogCut[],
  {
    transcriptVersion,
    requeue = false,
    limit,
  }: { transcriptVersion: number; requeue?: boolean; limit?: number },
): BacklogPlan {
  const plan: BacklogPlan = {
    transcribe: [],
    embed: [],
    counts: {
      transcribe: { missing: 0, failed: 0, stale: 0, requeued: 0 },
      embed: { missing: 0, failed: 0, stale: 0, requeued: 0 },
      inProgress: 0,
      ready: 0,
    },
  };
  for (const cut of cuts) {
    const transcribe = transcribeReason(cut, transcriptVersion, requeue);
    if (transcribe) {
      plan.counts.transcribe[transcribe] += 1;
      plan.transcribe.push(cut.cutId);
      continue;
    }
    const embed = embedReason(cut, requeue);
    if (embed) {
      plan.counts.embed[embed] += 1;
      plan.embed.push(cut.cutId);
      continue;
    }
    const { transcript } = cut;
    if (transcript?.queuedAt || transcript?.embedQueuedAt) {
      plan.counts.inProgress += 1;
    } else {
      plan.counts.ready += 1;
    }
  }
  if (limit !== undefined) {
    plan.transcribe = plan.transcribe.slice(0, limit);
    plan.embed = plan.embed.slice(
      0,
      Math.max(0, limit - plan.transcribe.length),
    );
  }
  return plan;
}

function transcribeReason(
  { transcript }: BacklogCut,
  transcriptVersion: number,
  requeue: boolean,
): TranscribeReason | null {
  if (!transcript) return 'missing';
  if (transcript.queuedAt) return requeue ? 'requeued' : null;
  if (transcript.failedAt) return 'failed';
  if (transcript.version === null || transcript.text === null) return 'missing';
  if (transcript.version < transcriptVersion) return 'stale';
  return null;
}

function embedReason(
  { transcript, embeddedHash, currentHash }: BacklogCut,
  requeue: boolean,
): EmbedReason | null {
  if (!transcript || transcript.text === null || transcript.queuedAt) {
    return null;
  }
  if (transcript.embedQueuedAt) return requeue ? 'requeued' : null;
  if (transcript.embedFailedAt) return 'failed';
  if (embeddedHash === null) return 'missing';
  if (embeddedHash !== currentHash) return 'stale';
  return null;
}
