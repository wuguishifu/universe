import type { SearchMode } from '@projects/janktm-contracts';

/** What the search page looks for: messages in one of the message modes, or images. */
export type SearchPageMode = SearchMode | 'images';

/** The search form's mode choices, the default first. */
export const SEARCH_MODE_OPTIONS: { value: SearchPageMode; label: string }[] = [
  { value: 'fused', label: 'Best matches' },
  { value: 'windows', label: 'Conversations' },
  { value: 'messages', label: 'Single messages' },
  { value: 'images', label: 'Images' },
];

/**
 * The channel picker's "All channels" value. A select item can't have an empty value, so the
 * form sends this and the page reads it as no channel filter.
 */
export const ALL_CHANNELS = 'all';

export const DEFAULT_SEARCH_MODE: SearchPageMode = 'fused';

/** The mode a `?mode=` value names, or the default for anything else. */
export function parseSearchMode(value: string | undefined): SearchPageMode {
  return (
    SEARCH_MODE_OPTIONS.find((option) => option.value === value)?.value ??
    DEFAULT_SEARCH_MODE
  );
}
