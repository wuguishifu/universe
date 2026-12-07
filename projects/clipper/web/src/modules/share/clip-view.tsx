'use client';

import { type Preloaded, usePreloadedQuery } from 'convex/react';
import { useState } from 'react';

import { Badge } from '@libs/web-ui';
import type { api } from '@platform/convex-contracts';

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
  const share = usePreloadedQuery(preloaded);
  // The URLs signed when the cut was first visible, which last for hours: later ones would reload
  // the player. Taken on the first render with a share, which can come after load if the cut is
  // made public while the page is open.
  const [media, setMedia] = useState(
    share && { video: share.videoUrl, poster: share.thumbnailUrl },
  );
  if (share && !media) {
    setMedia({ video: share.videoUrl, poster: share.thumbnailUrl });
  }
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
