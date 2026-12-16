'use client';

import { XIcon } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';

import type { ItemSelection } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';
import { Button } from '@libs/web-ui';

/**
 * What's selected in an album's grid and what to do with it, staying under the app's header
 * (`--album-sticky-top`) as the grid scrolls. Escape stops selecting.
 */
export function SelectionBar({
  selection,
  pageItems,
  children,
}: {
  selection: ItemSelection;
  /** The items on the page showing, for selecting them all. */
  pageItems: readonly AlbumItemSummary[];
  /** The app's actions (`selectionActions`), while anything is selected. */
  children: ReactNode;
}) {
  const { items, has, add, end } = selection;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // An open dialog or menu has handled it, closing itself.
      if (event.key === 'Escape' && !event.defaultPrevented) end();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [end]);

  return (
    <div
      role="toolbar"
      aria-label="Selected items"
      className="sticky top-[calc(var(--album-sticky-top,0px)+0.5rem)] z-20 mb-4 flex items-center gap-2 rounded-xl border border-border bg-card/95 p-2 shadow-lg backdrop-blur"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="Stop selecting"
        onClick={end}
      >
        <XIcon />
      </Button>
      <p className="min-w-0 truncate font-medium tabular-nums" role="status">
        {items.length === 0
          ? 'Select items'
          : `${items.length.toLocaleString()} selected`}
      </p>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <Button
          variant="ghost"
          disabled={pageItems.every((item) => has(item.id))}
          onClick={() => add(pageItems)}
        >
          Select page
        </Button>
        {items.length > 0 && children}
      </div>
    </div>
  );
}
