import type { TimelinePage, TimelineSquare } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

/** What's in a square. */
export type SquareContents<Other> =
  { type: 'item'; item: AlbumItemSummary } | { type: 'other'; other: Other };

/** What's in each of a page's squares, in order, without items it has lost (`dropListedItems`). */
export function contentsOf<Other>({
  items,
  order,
}: Pick<TimelinePage<Other>, 'items' | 'order'>): SquareContents<Other>[] {
  if (!order) return items.map((item) => ({ type: 'item', item }));
  const byId = new Map(items.map((item) => [item.id, item]));
  return order.flatMap((entry): SquareContents<Other>[] => {
    if (entry.type === 'other') return [entry];
    const item = byId.get(entry.itemId);
    return item ? [{ type: 'item', item }] : [];
  });
}

const read = new WeakMap<object, readonly TimelineSquare[]>();

/** A page's squares. Worked out once for each page, so that they're the same list every time. */
export function squaresOf(
  page: TimelinePage<{ id: string }>,
): readonly TimelineSquare[] {
  let squares = read.get(page);
  if (!squares) {
    squares = contentsOf(page).map((square) =>
      square.type === 'item'
        ? square.item
        : { id: square.other.id, canDelete: false, selectable: false },
    );
    read.set(page, squares);
  }
  return squares;
}
