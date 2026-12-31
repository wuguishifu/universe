// Only type imports (which Node strips), so the spec can run this file on Node's type stripping.
import type {
  ClipJobState,
  DetectState,
  EditState,
  OriginalStatus,
  OriginalViewStatus,
  PipelineStage,
  ShareOriginal,
} from '@projects/clipper-contracts';

/** The pipeline's final stages; an original isn't cut by hand before its pipeline ends. */
const FINAL_STAGES: readonly PipelineStage[] = [
  'ready',
  'nothing_found',
  'failed',
  'cancelled',
];

/** The final stages an original wasn't analyzed to the end of, so auto detect can still look at it. */
const UNFINISHED_STAGES: readonly PipelineStage[] = ['failed', 'cancelled'];

/** An edit's state, from its clip job's. It stays queued while it's cut (see OriginalsStore). */
export function editStateOf(state: ClipJobState): EditState {
  switch (state) {
    case 'queued':
    case 'processing':
      return 'cutting';
    case 'failed':
    case 'cancelled':
      return 'failed';
    case 'done':
      return 'done';
  }
}

/** An auto detect's state, from its clip job's: analyze ends it, or finalizeDetect fails it. */
export function detectStateOf(state: ClipJobState): DetectState {
  switch (state) {
    case 'queued':
    case 'processing':
      return 'detecting';
    case 'failed':
    case 'cancelled':
      return 'failed';
    case 'done':
      return 'done';
  }
}

export function originalStatus(
  clip: { rawDeletedAt: Date | null; pipelineStage: PipelineStage | null },
  edit: EditState | null,
  detect: DetectState | null = null,
): OriginalViewStatus {
  if (clip.rawDeletedAt !== null) return 'deleted';
  if (edit === 'cutting') return 'cutting';
  if (detect === 'detecting') return 'detecting';
  if (
    clip.pipelineStage !== null &&
    !FINAL_STAGES.includes(clip.pipelineStage)
  ) {
    return 'processing';
  }
  return 'ready';
}

/**
 * An original's status as GET /api/clips/:clipId has it, for clipper-desktop, which doesn't know
 * `detecting`: it's not to be cut yet, as it isn't while processing.
 */
export function clipOriginalStatus(status: OriginalViewStatus): OriginalStatus {
  return status === 'detecting' ? 'processing' : status;
}

/**
 * The original `cutId` was made from, for its share page: only for the original's owner, and only
 * while there's one to open or delete. One already cut by hand counts as gone, since it's deleted
 * right after its cut is saved.
 */
export function shareOriginal(
  original: {
    clip: {
      id: string;
      userId: string;
      rawDeletedAt: Date | null;
      rawKey: string | null;
      pipelineStage: PipelineStage | null;
    };
    edit: { job: { state: ClipJobState } } | null;
    detect: { job: { state: ClipJobState } } | null;
    aiCuts: { cut: { id: string } }[];
  } | null,
  cutId: string,
  viewerId: string | null,
): ShareOriginal | null {
  if (!original || original.clip.userId !== viewerId) return null;
  const { clip, detect, aiCuts } = original;
  const edit = original.edit && editStateOf(original.edit.job.state);
  if (clip.rawKey === null || edit === 'done') return null;
  const status = originalStatus(
    clip,
    edit,
    detect && detectStateOf(detect.job.state),
  );
  if (status === 'deleted') return null;
  return {
    clipId: clip.id,
    status,
    otherCutCount: aiCuts.filter(({ cut }) => cut.id !== cutId).length,
  };
}

/**
 * What asking to cut an original by hand does: start a cut (the first, or again after one
 * failed), find the one being cut, or nothing, and why.
 */
export type EditDecision =
  | { kind: 'start' }
  | { kind: 'existing' }
  | {
      kind: 'refuse';
      reason: 'deleted' | 'processing' | 'detecting' | 'already_cut';
    };

export function decideEdit(
  clip: {
    rawDeletedAt: Date | null;
    rawKey: string | null;
    pipelineStage: PipelineStage | null;
  },
  edit: EditState | null,
  detect: DetectState | null = null,
): EditDecision {
  if (clip.rawDeletedAt !== null || clip.rawKey === null) {
    return { kind: 'refuse', reason: 'deleted' };
  }
  if (edit === 'cutting') return { kind: 'existing' };
  if (edit === 'done') return { kind: 'refuse', reason: 'already_cut' };
  const status = originalStatus(clip, edit, detect);
  if (status === 'processing' || status === 'detecting') {
    return { kind: 'refuse', reason: status };
  }
  return { kind: 'start' };
}

/**
 * What asking to auto detect an original does: start one (the first, or again after one failed),
 * find the one looking or done, or nothing, and why. Each original is analyzed once, since another
 * look costs as much and finds much the same: a done detect isn't asked again, and neither is one
 * the pipeline has been over, whatever it found, unless it failed (or was cancelled).
 */
export type DetectDecision =
  | { kind: 'start' }
  | { kind: 'existing' }
  | {
      kind: 'refuse';
      reason:
        | 'deleted'
        | 'processing'
        | 'processed'
        | 'cutting'
        | 'already_cut'
        | 'too_long';
    };

/** `tooLong`: it's too long to proxy, so it can't be analyzed. Checked last, as only it can start. */
export function decideDetect(
  clip: {
    rawDeletedAt: Date | null;
    rawKey: string | null;
    pipelineStage: PipelineStage | null;
  },
  edit: EditState | null,
  detect: DetectState | null,
  tooLong = false,
): DetectDecision {
  if (clip.rawDeletedAt !== null || clip.rawKey === null) {
    return { kind: 'refuse', reason: 'deleted' };
  }
  if (detect === 'detecting' || detect === 'done') return { kind: 'existing' };
  const status = originalStatus(clip, edit, detect);
  if (status === 'cutting' || status === 'processing') {
    return { kind: 'refuse', reason: status };
  }
  // Cut, with its original still here only because deleting it failed: it's on its way out.
  if (edit === 'done') return { kind: 'refuse', reason: 'already_cut' };
  if (
    clip.pipelineStage !== null &&
    !UNFINISHED_STAGES.includes(clip.pipelineStage)
  ) {
    return { kind: 'refuse', reason: 'processed' };
  }
  if (tooLong) return { kind: 'refuse', reason: 'too_long' };
  return { kind: 'start' };
}

/**
 * The cut within the original, or null if too little of it is. A player can report a duration a
 * little past the one the recorder measured, so an end past the original's is pulled back to it.
 */
export function fitEdit(
  edit: { startSec: number; endSec: number },
  durationSec: number,
  minSec: number,
): { startSec: number; endSec: number } | null {
  const endSec = Math.min(edit.endSec, durationSec);
  if (edit.startSec < 0 || endSec - edit.startSec < minSec) return null;
  return { startSec: edit.startSec, endSec };
}

/**
 * What a downloaded original is saved as: its game and recording time, e.g.
 * "Valorant 2026-12-08 21-41-37.mp4", without characters file systems refuse.
 */
export function originalFilename(
  game: string | null,
  recordedAt: string | null,
): string {
  const when = recordedAt?.slice(0, 19).replace('T', ' ').replaceAll(':', '-');
  const name = [game ?? 'Recording', when].filter(Boolean).join(' ');
  const safe = [...name]
    .map((char) => (char < ' ' || '\\/:*?"<>|'.includes(char) ? '_' : char))
    .join('');
  return `${safe.trim()}.mp4`;
}
