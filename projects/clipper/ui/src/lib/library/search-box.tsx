'use client';

import { SearchIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@libs/web-ui';
import { MAX_LIBRARY_SEARCH_LENGTH } from '@projects/clipper-contracts';

import { parseSearch } from './view';

/** How long typing has to pause before the library searches. */
const SEARCH_DELAY_MS = 250;

/**
 * The library's search: it searches once typing pauses, or on Enter, and clears with the X or
 * Escape. `value` is the search the library shows (the URL's), which the box follows only when it
 * changes some other way, like going back. Only the user's `own` clips are searched by what happens
 * in them; others' are by title.
 */
export function SearchBox({
  value,
  own,
  onSearch,
}: {
  value: string | undefined;
  own: boolean;
  onSearch: (q: string | undefined) => void;
}) {
  const [text, setText] = useState(value ?? '');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The search this box last asked for. When the URL comes back with it, that's this box's own
  // search arriving, maybe after more was typed: taking it would wipe what was typed since.
  const asked = useRef(value);
  // The latest onSearch, for a search that fires after a pause: the one from the keystroke's render
  // holds the library's view from then, so a filter picked since would be undone.
  const latestOnSearch = useRef(onSearch);
  useEffect(() => {
    latestOnSearch.current = onSearch;
  });

  useEffect(() => {
    if (value === asked.current) return;
    asked.current = value;
    clearTimeout(timer.current);
    setText(value ?? '');
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const search = (next: string) => {
    clearTimeout(timer.current);
    const q = parseSearch(next);
    if (q === asked.current) return;
    asked.current = q;
    latestOnSearch.current(q);
  };

  return (
    <InputGroup className="w-full sm:max-w-80">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        placeholder={
          own ? 'Search by title or what happens' : 'Search by title'
        }
        aria-label={own ? 'Search your clips' : 'Search these clips'}
        maxLength={MAX_LIBRARY_SEARCH_LENGTH}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => search(next), SEARCH_DELAY_MS);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') search(text);
          if (event.key === 'Escape' && text) {
            setText('');
            search('');
          }
        }}
      />
      {text && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Clear search"
            onClick={() => {
              setText('');
              search('');
            }}
          >
            <XIcon />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
