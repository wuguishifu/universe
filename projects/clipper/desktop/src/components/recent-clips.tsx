import { Upload } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Badge, Button, Progress } from '@libs/web-ui';

import {
  type Clip,
  type ClipList,
  type ClipState,
  commands,
  onClipsChanged,
} from '../lib/commands';

const STATE_LABEL: Record<ClipState, string> = {
  saved: 'Not uploaded',
  queued: 'Waiting to upload',
  uploading: 'Uploading',
  sent: 'Sent',
  failed: "Couldn't upload",
};

/** The clips saved on this PC, most recent first, and how their uploads are going. */
export function RecentClips() {
  const [list, setList] = useState<ClipList>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const refresh = () =>
      commands.listClips().then(
        (next) => {
          setList(next);
          setError(undefined);
        },
        (e: unknown) => setError(String(e)),
      );
    void refresh();
    return onClipsChanged(() => void refresh());
  }, []);

  if (error) return <p className="text-critical text-sm">{error}</p>;
  if (!list || list.clips.length === 0) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">Recent clips</h2>
      {!list.uploadsConfigured && (
        <p className="text-muted-foreground text-sm">
          This build of Clipper doesn't upload clips (it was built without
          CLIPPER_SERVICE_URL).
        </p>
      )}
      <ul className="bg-card divide-y rounded-lg border">
        {list.clips.map((clip) => (
          <ClipRow
            key={clip.id}
            clip={clip}
            canUpload={list.uploadsConfigured}
          />
        ))}
      </ul>
    </section>
  );
}

function ClipRow({ clip, canUpload }: { clip: Clip; canUpload: boolean }) {
  const name = clip.path.split(/[\\/]/).pop() ?? clip.path;
  const progress =
    clip.sizeBytes && clip.state === 'uploading'
      ? Math.min(100, (clip.uploadedBytes / clip.sizeBytes) * 100)
      : undefined;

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
          variant={clip.state === 'failed' ? 'destructive' : 'secondary'}
          className="shrink-0"
          title={clip.clipId ? `Clip ${clip.clipId}` : undefined}
        >
          {STATE_LABEL[clip.state]}
        </Badge>
        {(clip.state === 'saved' || clip.state === 'failed') && (
          <Button
            variant="outline"
            size="sm"
            disabled={!canUpload}
            onClick={() => void commands.uploadClip(clip.id)}
          >
            <Upload aria-hidden />
            {clip.state === 'failed' ? 'Try again' : 'Upload'}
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
    </li>
  );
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
