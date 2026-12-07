'use client';

import { preloadedQueryResult } from 'convex/nextjs';
import { type Preloaded, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useMemo, useRef, useState } from 'react';

import { Badge } from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { useSigningWindow } from '../signing/use-signing-window';

import { OwnerControls } from './owner-controls';
import { PrivateClip } from './private-clip';
import { formatDuration, formatRecordedDate } from './site';

/**
 * A cut, live: its video and what's known about it, and for its owner, what they can change. Shows
 * the private card once it's not theirs to see (made private while open, or never public).
 */
export function ClipView({
  cutId,
  preloaded,
}: {
  cutId: string;
  preloaded: Preloaded<typeof api.clipper.share.get>;
}) {
  const share = useLiveShare(cutId, preloaded);
  // The URLs signed when the cut was first visible, kept so a newer window's URLs don't reload the
  // player. Taken on the first render with a share, which can come after load if the cut is made
  // public while the page is open, and dropped when it goes private so it comes back with fresh ones.
  const [media, setMedia] = useState(
    share && { video: share.videoUrl, poster: share.thumbnailUrl },
  );
  if (share && !media) {
    setMedia({ video: share.videoUrl, poster: share.thumbnailUrl });
  }
  if (!share && media) setMedia(null);
  // Where to pick the video back up after its expired URL was swapped for a fresh one.
  const resumeAt = useRef<number>(undefined);
  if (!share || !media) return <PrivateClip cutId={cutId} />;

  const recorded = share.recordedAt && formatRecordedDate(share.recordedAt);
  return (
    <article className="flex flex-col gap-4">
      <video
        src={media.video}
        poster={media.poster}
        controls
        playsInline
        preload="metadata"
        // A page left open outlives its URLs, which fail on the next play or seek. Take the newest,
        // unless that's the one that failed.
        onError={(event) => {
          if (media.video === share.videoUrl) return;
          resumeAt.current = event.currentTarget.currentTime;
          setMedia({ video: share.videoUrl, poster: share.thumbnailUrl });
        }}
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

type Share = FunctionReturnType<typeof api.clipper.share.get>;

/**
 * The share page's query, live, starting from what the server preloaded. Unlike
 * `usePreloadedQuery`, it moves on to each new signing window: Convex refuses a window more than
 * one from its own, so the preloaded one would fail on the first rerun after the page had been
 * open a few hours. While a new window's query loads, it keeps the last answer.
 */
function useLiveShare(
  cutId: string,
  preloaded: Preloaded<typeof api.clipper.share.get>,
): Share {
  const signingWindow = useSigningWindow();
  const preloadedShare = useMemo(
    () => preloadedQueryResult(preloaded),
    [preloaded],
  );
  const live = useQuery(api.clipper.share.get, { cutId, signingWindow });
  const last = useRef(preloadedShare);
  if (live !== undefined) last.current = live;
  return live === undefined ? last.current : live;
}
