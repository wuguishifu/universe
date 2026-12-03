import type { SearchMode } from '@projects/janktm-contracts';

/** The search form's mode choices, the default first. */
export const SEARCH_MODE_OPTIONS: { value: SearchMode; label: string }[] = [
  { value: 'fused', label: 'Best matches' },
  { value: 'windows', label: 'Conversations' },
  { value: 'messages', label: 'Single messages' },
];

/**
 * The channel picker's "All channels" value. A select item can't have an empty value, so the
 * form sends this and the page reads it as no channel filter.
 */
export const ALL_CHANNELS = 'all';

export const DEFAULT_SEARCH_MODE: SearchMode = 'fused';

/** The mode a `?mode=` value names, or the default for anything else. */
export function parseSearchMode(value: string | undefined): SearchMode {
  return (
    SEARCH_MODE_OPTIONS.find((option) => option.value === value)?.value ??
    DEFAULT_SEARCH_MODE
  );
}
