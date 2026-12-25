'use client';

import type { ReactNode } from 'react';

import { Skeleton } from '@libs/web-ui';
import { useShare } from '@projects/clipper-client';

import { useClipperUi } from '../providers/clipper-ui-provider';
import { ServiceErrorState } from '../service/service-error-state';

import { ClipView } from './clip-view';

/**
 * A cut's page, loaded as whoever's looking: `notFound` when they can't see it (it's private and
 * not theirs, or doesn't exist, which look the same). `?t=` (seconds) starts the video there, as a
 * search's line links to it.
 */
export function Clip({
  cutId,
  notFound,
}: {
  cutId: string;
  notFound: ReactNode;
}) {
  const share = useShare(cutId);
  const startAtSec = parseStartAt(useClipperUi().useSearchParams().get('t'));
  // Only a first load that failed shows the error: a refetch that fails (for fresh URLs, say)
  // keeps the cut that's already showing.
  if (share.data === undefined) {
    return share.isError ? (
      <ServiceErrorState
        error={share.error}
        title="Couldn't load this clip"
        onRetry={() => void share.refetch()}
      />
    ) : (
      <ClipSkeleton />
    );
  }
  if (share.data === null) return <>{notFound}</>;
  return (
    <ClipView
      share={share.data}
      startAtSec={startAtSec}
      onExpired={async () =>
        (await share.refetch({ cancelRefetch: false })).data
      }
    />
  );
}

/** `?t=` as a time to start at: whole or fractional seconds from 0; anything else is none. */
export function parseStartAt(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

export function ClipSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="aspect-video w-full rounded-lg" />
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
    </div>
  );
}
