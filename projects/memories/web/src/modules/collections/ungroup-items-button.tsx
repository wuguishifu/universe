'use client';

import { Ungroup } from 'lucide-react';

import { Button } from '@libs/web-ui';
import {
  describeCollectionError,
  useUngroupItems,
} from '@projects/memories-client';
import type {
  AlbumItemSummary,
  Collection,
} from '@projects/memories-contracts';

import { useChangedCount } from '../items/use-changed-count';

/** Takes the selected items out of a collection. They stay in the album, so it doesn't ask. */
export function UngroupItemsButton({
  collection,
  items,
  onRemoved,
}: {
  collection: Collection;
  items: AlbumItemSummary[];
  onRemoved: (count: number) => void;
}) {
  const changed = useChangedCount(onRemoved);
  const ungroup = useUngroupItems(collection, changed.add);
  const run = async () => {
    changed.start();
    try {
      await ungroup.mutateAsync(items.map((item) => item.id));
    } catch {
      return;
    }
    changed.finish();
  };
  return (
    <>
      {ungroup.error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {describeCollectionError(ungroup.error)}
        </p>
      )}
      <Button
        variant="outline"
        disabled={ungroup.isPending}
        onClick={() => void run()}
      >
        <Ungroup data-icon="inline-start" />
        <span className="max-lg:sr-only">Ungroup</span>
      </Button>
    </>
  );
}
