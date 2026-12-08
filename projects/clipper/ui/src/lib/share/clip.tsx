'use client';

import type { ReactNode } from 'react';

import { Skeleton } from '@libs/web-ui';

import { ServiceErrorState } from '../service/service-error-state';

import { ClipView } from './clip-view';
import { useShare } from './queries';

/**
 * A cut's page, loaded as whoever's looking: `notFound` when they can't see it (it's private and
 * not theirs, or doesn't exist, which look the same).
 */
export function Clip({
  cutId,
  notFound,
}: {
  cutId: string;
  notFound: ReactNode;
}) {
  const share = useShare(cutId);
  if (share.isError) {
    return (
      <ServiceErrorState
        error={share.error}
        title="Couldn't load this clip"
        onRetry={() => void share.refetch()}
      />
    );
  }
  if (share.data === undefined) return <ClipSkeleton />;
  if (share.data === null) return <>{notFound}</>;
  return (
    <ClipView
      share={share.data}
      onExpired={async () =>
        (await share.refetch({ cancelRefetch: false })).data
      }
    />
  );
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
