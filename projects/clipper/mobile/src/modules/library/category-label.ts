import type { ClipCategory } from '@projects/clipper-contracts';

/** A category as it's shown: `funny` is "Funny". */
export function categoryLabel(category: ClipCategory): string {
  return category.charAt(0).toUpperCase() + category.slice(1);
}
