import {
  CircleDot,
  CircleOff,
  EyeOff,
  Film,
  FileVideo,
  FolderOpen,
  Pause,
  Scissors,
  Settings,
  Video,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

import { Button } from '@libs/web-ui';

import { RecentClips } from '../../clips/components/recent-clips';
import { useAppSelector } from '../../store';
import { type VideoState, commands } from '../../tauri/lib/commands';
import { selectCapture } from '../store/capture-slice';

import { SourcePicker } from './source-picker';
import { TrackList } from './track-list';

function formatSeconds(seconds: number) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** What a clip saved now would show of the window. */
function VideoStateNote({ state }: { state: VideoState }) {
  switch (state) {
    case 'live':
      return (
        <>
          <Video className="text-good size-4 shrink-0" aria-hidden />
          Live
        </>
      );
    case 'notInFocus':
      return (
        <>
          <EyeOff className="text-warning size-4 shrink-0" aria-hidden />
          Window minimized: clips show “Window not in focus” until it’s back
        </>
      );
    case 'noFrames':
      return (
        <>
          <Pause
            className="text-muted-foreground size-4 shrink-0"
            aria-hidden
          />
          No new frames from the window: clips show its last one
        </>
      );
  }
}

export function HomeScreen() {
  const { status, error, saveError } = useAppSelector(selectCapture);
  const [openError, setOpenError] = useState<string>();
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 p-8">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Clipper</h1>
          <p className="text-muted-foreground text-sm">
            Keeps the last few minutes of gameplay so you can save them.
          </p>
        </div>
        <div className="flex gap-1">
          <Button
            asChild
            variant="ghost"
            size="icon-lg"
            aria-label="Library"
            title="Library"
          >
            <Link to="/library">
              <Film aria-hidden />
            </Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="icon-lg"
            aria-label="Originals"
            title="Originals: cut a recording by hand"
          >
            <Link to="/originals">
              <FileVideo aria-hidden />
            </Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="icon-lg"
            aria-label="Settings"
            title="Settings"
          >
            <Link to="/settings">
              <Settings aria-hidden />
            </Link>
          </Button>
        </div>
      </header>

      <section className="bg-card flex flex-col gap-4 rounded-lg border p-4">
        {error ? (
          <p className="text-critical text-sm">{error}</p>
        ) : !status ? (
          <p className="text-muted-foreground text-sm">Connecting…</p>
        ) : (
          <>
            <SourcePicker source={status.source} mode={status.mode} />
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Replay buffer</dt>
              <dd className="flex items-center gap-2">
                {status.recording ? (
                  <CircleDot className="text-good size-4" aria-hidden />
                ) : (
                  <CircleOff
                    className="text-muted-foreground size-4"
                    aria-hidden
                  />
                )}
                {status.recording ? 'Recording' : 'Not recording'}
              </dd>
              {status.videoState && (
                <>
                  <dt className="text-muted-foreground">Video</dt>
                  <dd className="flex items-center gap-2">
                    <VideoStateNote state={status.videoState} />
                  </dd>
                </>
              )}
              <dt className="text-muted-foreground">Clip length</dt>
              <dd>
                {formatSeconds(status.bufferedSeconds)} of{' '}
                {formatSeconds(status.bufferSeconds)}
              </dd>
              <dt className="text-muted-foreground">Saves to</dt>
              <dd className="break-all">{status.library.originals}</dd>
            </dl>
            {status.lastError && (
              <p className="text-critical text-sm wrap-break-word">
                {status.lastError}
              </p>
            )}
            <div className="flex items-center gap-3">
              <Button
                onClick={() => void commands.saveClip()}
                disabled={!status.recording}
              >
                <Scissors aria-hidden />
                Save clip
              </Button>
              <span className="text-muted-foreground text-sm">
                or press <kbd className="font-mono">{status.shortcut}</kbd> in
                game
              </span>
              <Button
                variant="outline"
                className="ml-auto"
                onClick={() =>
                  commands.openFolder(status.library.originals).then(
                    () => setOpenError(undefined),
                    (e: unknown) => setOpenError(String(e)),
                  )
                }
              >
                <FolderOpen aria-hidden />
                Open originals folder
              </Button>
            </div>
            {openError && (
              <p className="text-critical text-sm wrap-break-word">
                Couldn't open the originals folder: {openError}
              </p>
            )}
            {saveError && (
              <p className="text-critical text-sm wrap-break-word">
                Couldn't save the clip: {saveError}
              </p>
            )}
          </>
        )}
      </section>

      {status && (
        <section className="bg-card rounded-lg border p-4">
          <TrackList status={status} />
        </section>
      )}

      <RecentClips />
    </main>
  );
}
