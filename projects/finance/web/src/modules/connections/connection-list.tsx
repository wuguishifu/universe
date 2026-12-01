import { Fragment } from 'react';

import {
  Alert,
  AlertDescription,
  Empty,
  EmptyHeader,
  EmptyTitle,
  ItemGroup,
  ItemSeparator,
  Skeleton,
} from '@libs/web-ui';

import { loadOverview } from '../finance-service/call';

import { ConnectionRow } from './connection-row';

/** The user's linked items, loaded from finance-service on the server. */
export async function ConnectionList() {
  const result = await loadOverview();
  if (!result.ok) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          Couldn&apos;t load your connections: {result.message}
        </AlertDescription>
      </Alert>
    );
  }

  const { items } = result.overview;
  if (!items.length) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>Nothing linked yet</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }
  const renderedAt = Date.now();
  return (
    <ItemGroup className="gap-0 rounded-lg border">
      {items.map((item, i) => (
        <Fragment key={item.itemId}>
          {i > 0 && <ItemSeparator className="my-0" />}
          <ConnectionRow item={item} renderedAt={renderedAt} />
        </Fragment>
      ))}
    </ItemGroup>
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
