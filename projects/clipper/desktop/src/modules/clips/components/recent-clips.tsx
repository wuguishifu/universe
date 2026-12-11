import { Scissors, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { Badge, Button, Progress } from '@libs/web-ui';

import { localOriginalRoute } from '../../library/lib/local-source';
import {
  type Clip,
  type ClipList,
  type ClipState,
  type ClipStatus,
  commands,
  type Cut,
  onClipsChanged,
  onResultsChanged,
  type PipelineStage,
  type Results,
} from '../../tauri/lib/commands';

const STATE_LABEL: Record<ClipState, string> = {
  saved: 'Not uploaded',
  queued: 'Waiting to upload',
  uploading: 'Uploading',
  sent: 'Sent',
  failed: "Couldn't upload",
};

const STAGE_LABEL: Record<PipelineStage, string> = {
  proxying: 'Preparing',
  analyzing: 'Finding moments',
  awaiting_original: 'Waiting for upload',
  cutting: 'Cutting',
  ready: 'Ready',
  nothing_found: 'Nothing found',
  failed: 'Processing failed',
  cancelled: 'Cancelled',
};

/** Why the results can't be shown, if they can't. */
const RESULTS_NOTE: Partial<Record<Results['state'], string>> = {
  signedOut: 'Sign in to see what Clipper found in your clips.',
  noAccess:
    "This account isn't invited to Clipper, so its results can't be shown.",
};

/**
 * The clips saved on this PC, most recent first: how their uploads are going and, once sent,
 * what clipper-service found in them, live.
 */
export function RecentClips() {
  const [list, setList] = useState<ClipList>();
  const [results, setResults] = useState<Results>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const refreshClips = () =>
      commands.listClips().then(
        (next) => {
          setList(next);
          setError(undefined);
        },
        (e: unknown) => setError(String(e)),
      );
    const refreshResults = () => commands.getResults().then(setResults);
    void refreshClips();
    void refreshResults();
    const stopClips = onClipsChanged(() => void refreshClips());
    const stopResults = onResultsChanged(() => void refreshResults());
    return () => {
      stopClips();
      stopResults();
    };
  }, []);

  if (error) return <p className="text-critical text-sm">{error}</p>;
  if (!list || list.clips.length === 0) return null;

  const live = results?.state === 'live' ? results.clips : undefined;
  const anySent = list.clips.some((clip) => clip.state === 'sent');
  const anyQueued = list.clips.some((clip) => clip.state === 'queued');
  const note =
    results?.state === 'unavailable'
      ? `Couldn't get your clips' results: ${results.message}`
      : results && RESULTS_NOTE[results.state];

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">Recent clips</h2>
      {!list.uploadsConfigured && (
        <p className="text-muted-foreground text-sm">
          This build of Clipper doesn't upload clips (it was built without
          CLIPPER_SERVICE_URL).
        </p>
      )}
      {list.uploadsConfigured && list.waitingForGame && anyQueued && (
        <p className="text-muted-foreground text-sm">
          Clips upload once your game is closed, so they don't slow it down.
        </p>
      )}
      {anySent && note && (
        <p className="text-muted-foreground text-sm break-words">{note}</p>
      )}
      <ul className="bg-card divide-y rounded-lg border">
        {list.clips.map((clip) => (
          <ClipRow
            key={clip.id}
            clip={clip}
            status={clip.clipId ? live?.[clip.clipId] : undefined}
            canUpload={list.uploadsConfigured}
          />
        ))}
      </ul>
    </section>
  );
}

function ClipRow({
  clip,
  status,
  canUpload,
}: {
  clip: Clip;
  /** What clipper-service has made of it, once it's been sent. */
  status: ClipStatus | undefined;
  canUpload: boolean;
}) {
  const name = clip.path.split(/[\\/]/).pop() ?? clip.path;
  const progress =
    clip.sizeBytes && clip.state === 'uploading'
      ? Math.min(100, (clip.uploadedBytes / clip.sizeBytes) * 100)
      : undefined;
  const pipeline = clip.state === 'sent' ? status?.pipeline : undefined;
  const badge = pipeline
    ? STAGE_LABEL[pipeline.stage]
    : STATE_LABEL[clip.state];
  const failed = clip.state === 'failed' || pipeline?.stage === 'failed';

  return (
    <li className="flex flex-col gap-2 p-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium" title={clip.path}>
            {name}
          </span>
          <span className="text-muted-foreground text-xs">
            {formatSavedAt(clip.savedAt)}
            {clip.durationSec !== null &&
              ` · ${formatDuration(clip.durationSec)}`}
            {clip.sizeBytes !== null && ` · ${formatSize(clip.sizeBytes)}`}
          </span>
        </div>
        <Badge
          variant={failed ? 'destructive' : 'secondary'}
          className="shrink-0"
          title={clipTitle(clip, status)}
        >
          {badge}
        </Badge>
        {(clip.state === 'saved' || clip.state === 'failed') && (
          <Button
            variant="outline"
            size="sm"
            disabled={!canUpload}
            title="Uploads the original, then deletes it from this device"
            onClick={() => void commands.uploadClip(clip.id)}
          >
            <Upload aria-hidden />
            {clip.state === 'failed' ? 'Try again' : 'Upload'}
          </Button>
        )}
        {(clip.state === 'saved' || clip.state === 'failed') && (
          <Button asChild variant="outline" size="sm">
            <Link to={localOriginalRoute(String(clip.id))}>
              <Scissors aria-hidden />
              Edit
            </Link>
          </Button>
        )}
        {clip.clipId &&
          (status?.original === 'ready' || status?.original === 'cutting') && (
            <Button asChild variant="outline" size="sm">
              <Link to={`/originals/${encodeURIComponent(clip.clipId)}`}>
                <Scissors aria-hidden />
                Edit
              </Link>
            </Button>
          )}
      </div>
      {progress !== undefined && (
        <Progress value={progress} aria-label={`Uploading ${name}`} />
      )}
      {clip.error && (
        <p
          className={
            clip.state === 'failed'
              ? 'text-critical break-words'
              : 'text-muted-foreground break-words'
          }
        >
          {clip.error}
        </p>
      )}
      {pipeline?.stage === 'failed' && (
        <p className="text-critical break-words">
          {pipeline.failedAt
            ? `Failed while ${STAGE_LABEL[pipeline.failedAt].toLowerCase()}`
            : 'Failed'}
          {pipeline.error ? `: ${pipeline.error}` : ''}
        </p>
      )}
      {pipeline && pipeline.cuts.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {pipeline.cuts.map((cut) => (
            <Moment key={cut.index} cut={cut} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** A moment found in the clip, and where its cut is (it isn't downloadable yet). */
function Moment({ cut }: { cut: Cut }) {
  return (
    <li className="bg-muted/50 flex flex-col gap-0.5 rounded-md px-2.5 py-1.5">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground shrink-0 font-mono text-xs">
          {formatDuration(cut.startSec)}–{formatDuration(cut.endSec)}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{cut.title}</span>
        <Badge variant="outline" className="shrink-0 capitalize">
          {cut.category}
        </Badge>
        <span className="text-muted-foreground shrink-0 text-xs">
          {Math.round(cut.confidence * 100)}%
        </span>
      </div>
      <span
        className="text-muted-foreground truncate font-mono text-xs"
        title={`${cut.bucket}/${cut.key}`}
      >
        {cut.key}
      </span>
    </li>
  );
}

function clipTitle(clip: Clip, status: ClipStatus | undefined) {
  if (!clip.clipId) return undefined;
  const checksum = status?.checksumCrc64nvme;
  return checksum
    ? `Clip ${clip.clipId} · CRC64-NVME ${checksum}`
    : `Clip ${clip.clipId}`;
}

function formatSavedAt(savedAt: string) {
  // Local time with no offset, which Date reads as local.
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return savedAt;
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatDuration(seconds: number) {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}
