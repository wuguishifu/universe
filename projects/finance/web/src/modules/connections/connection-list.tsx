import { Skeleton } from '@libs/web-ui';

import { loadOverview } from '../finance-service/call';

import { ConnectionRow } from './connection-row';

/** The user's linked items, loaded from finance-service on the server. */
export async function ConnectionList() {
  const result = await loadOverview();
  if (!result.ok) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Couldn&apos;t load your connections: {result.message}
      </p>
    );
  }

  const { items } = result.overview;
  if (!items.length) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        Nothing linked yet.
      </p>
    );
  }
  return (
    <ul className="divide-y rounded-lg border">
      {items.map((item) => (
        <ConnectionRow key={item.itemId} item={item} />
      ))}
    </ul>
  );
}

export function ConnectionListSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  );
}
