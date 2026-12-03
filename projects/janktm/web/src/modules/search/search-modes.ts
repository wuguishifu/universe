import type { SearchMode } from '@projects/janktm-contracts';

/** The search form's mode choices, the default first. */
export const SEARCH_MODE_OPTIONS: { value: SearchMode; label: string }[] = [
  { value: 'fused', label: 'Best matches' },
  { value: 'windows', label: 'Conversations' },
  { value: 'messages', label: 'Single messages' },
];

export const DEFAULT_SEARCH_MODE: SearchMode = 'fused';

/** The mode a `?mode=` value names, or the default for anything else. */
export function parseSearchMode(value: string | undefined): SearchMode {
  return (
    SEARCH_MODE_OPTIONS.find((option) => option.value === value)?.value ??
    DEFAULT_SEARCH_MODE
  );
}
