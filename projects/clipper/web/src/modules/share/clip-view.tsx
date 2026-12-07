'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

import { Badge } from '@libs/web-ui';
import type { Share } from '@projects/clipper-contracts';

import { OwnerControls } from './owner-controls';
import { formatDuration, formatRecordedDate } from './site';

/** A cut: its video and what's known about it, and for its owner, what they can change. */
export function ClipView({ share }: { share: Share }) {
  const router = useRouter();
  // The URLs the page first loaded with, kept so the URLs a refresh brings don't reload the player.
  const [media, setMedia] = useState({
    video: share.videoUrl,
    poster: share.thumbnailUrl,
  });
  // A page left open outlives its URLs, which fail on the next play or seek: the page is loaded
  // again for fresh ones, and the video picks up where it was.
  const [failed, setFailed] = useState<string>();
  if (failed === media.video && share.videoUrl !== media.video) {
    setMedia({ video: share.videoUrl, poster: share.thumbnailUrl });
  }
  const [refreshing, startRefresh] = useTransition();
  const retrying = useRef(false);
  // URLs loaded again since the video last played. One that fails again before it plays can't be
  // played (its file is gone, or the browser can't decode it), so the player is left showing the
  // error. Playing clears it, so a later blip gets its retry too; a reload never plays by itself,
  // so this can't loop.
  const reloaded = useRef(new Set<string>());
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (refreshing || !retrying.current) return;
    retrying.current = false;
    // The refresh brought the same URL back, so it wasn't the URL that failed (the network, say):
    // the player gives up on an error, so it's told to try again, once.
    if (
      failed !== undefined &&
      share.videoUrl === failed &&
      !reloaded.current.has(failed)
    ) {
      reloaded.current.add(failed);
      video.current?.load();
    }
  }, [refreshing, share.videoUrl, failed]);
  const resumeAt = useRef<number>(undefined);

  const recorded = share.recordedAt && formatRecordedDate(share.recordedAt);
  return (
    <article className="flex flex-col gap-4">
      <video
        ref={video}
        src={media.video}
        poster={media.poster}
        controls
        playsInline
        preload="metadata"
        onError={(event) => {
          resumeAt.current = event.currentTarget.currentTime;
          setFailed(media.video);
          retrying.current = true;
          startRefresh(() => router.refresh());
        }}
        onPlaying={() => reloaded.current.clear()}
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
        <Badge variant="secondary" className="self-start capitalize">
          {share.category}
        </Badge>
      </div>
      {share.isOwner && share.superseded && (
        <p className="text-sm text-muted-foreground">
          This clip went through Clipper again since, so it isn&apos;t in your
          library. Its link still works.
        </p>
      )}
    </article>
  );
}
