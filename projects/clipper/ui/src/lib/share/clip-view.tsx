'use client';

import { useCallback, useRef, useState } from 'react';

import { Badge } from '@libs/web-ui';
import { formatDuration, formatRecordedDate } from '@projects/clipper-client';
import type { Share } from '@projects/clipper-contracts';

import { persistVolume } from '../player/use-volume';

import { DownloadCutButton } from './cut-actions';
import { OwnerControls } from './owner-controls';
import { TranscriptPanel } from './transcript-panel';

/** A cut: its video and what's known about it, and for its owner, what they can change (see Clip). */
export function ClipView({
  share,
  startAtSec,
  onExpired,
}: {
  share: Share;
  /** Where the video starts, in seconds, the first time it loads. */
  startAtSec?: number;
  /** Loads the cut again, for fresh URLs; resolves with what it loaded. */
  onExpired: () => Promise<Share | null | undefined>;
}) {
  // The URLs the page first loaded with, kept so the URLs a refetch brings don't reload the player.
  const [media, setMedia] = useState({
    video: share.videoUrl,
    poster: share.thumbnailUrl,
  });
  // A page left open outlives its URLs, which fail on the next play or seek: the cut is loaded
  // again for fresh ones, and the video picks up where it was.
  const [failed, setFailed] = useState<string>();
  if (failed === media.video && share.videoUrl !== media.video) {
    setMedia({ video: share.videoUrl, poster: share.thumbnailUrl });
  }
  // URLs loaded again since the video last played. One that fails again before it plays can't be
  // played (its file is gone, or the browser can't decode it), so the player is left showing the
  // error. Playing clears it, so a later blip gets its retry too; a reload never plays by itself,
  // so this can't loop.
  const reloaded = useRef(new Set<string>());
  const video = useRef<HTMLVideoElement>(null);
  const videoRef = useCallback((element: HTMLVideoElement | null) => {
    video.current = element;
    const unbind = persistVolume(element);
    // With a cleanup returned, React calls this on unmount instead of passing null.
    return () => {
      unbind?.();
      video.current = null;
    };
  }, []);
  // Where to put the video once it has loaded: `startAtSec` the first time, then where it was when
  // a fresh URL replaced one that failed.
  const resumeAt = useRef<number | undefined>(startAtSec);
  const [currentTimeSec, setCurrentTimeSec] = useState(startAtSec ?? 0);
  const seek = (timeSec: number) => {
    const player = video.current;
    if (!player) return;
    player.currentTime = timeSec;
    void player.play().catch(() => undefined);
  };

  const retry = async (url: string) => {
    const fresh = await onExpired();
    // The same URL came back, so it wasn't the URL that failed (the network, say): the player
    // gives up on an error, so it's told to try again, once.
    if (fresh?.videoUrl === url && !reloaded.current.has(url)) {
      reloaded.current.add(url);
      video.current?.load();
    }
  };

  const recorded = share.recordedAt && formatRecordedDate(share.recordedAt);
  return (
    <article className="flex flex-col gap-4">
      <video
        ref={videoRef}
        src={media.video}
        poster={media.poster}
        controls
        playsInline
        preload="metadata"
        onError={(event) => {
          resumeAt.current = event.currentTarget.currentTime;
          setFailed(media.video);
          void retry(media.video);
        }}
        onPlaying={() => reloaded.current.clear()}
        onTimeUpdate={(event) =>
          setCurrentTimeSec(event.currentTarget.currentTime)
        }
        onLoadedMetadata={(event) => {
          if (resumeAt.current === undefined) return;
          event.currentTarget.currentTime = resumeAt.current;
          resumeAt.current = undefined;
        }}
        className="w-full rounded-lg bg-black"
        style={{
          aspectRatio:
            share.width && share.height
              ? `${share.width} / ${share.height}`
              : '16 / 9',
        }}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          {share.isOwner ? (
            <OwnerControls share={share} />
          ) : (
            <h1 className="text-xl font-semibold text-balance">
              {share.title}
            </h1>
          )}
          <p className="text-sm text-muted-foreground">
            {[
              share.game,
              share.displayName && `by ${share.displayName}`,
              recorded,
              share.durationSec !== null && formatDuration(share.durationSec),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="flex items-start gap-2 self-start">
          <DownloadCutButton cutId={share.cutId} />
          <Badge variant="secondary" className="mt-1 capitalize">
            {share.category}
          </Badge>
        </div>
      </div>
      {share.isOwner && (
        <TranscriptPanel
          cutId={share.cutId}
          currentTimeSec={currentTimeSec}
          onSeek={seek}
        />
      )}
      {share.isOwner && share.superseded && (
        <p className="text-sm text-muted-foreground">
          This clip went through Clipper again since, so it isn&apos;t in your
          library. Its link still works.
        </p>
      )}
    </article>
  );
}
