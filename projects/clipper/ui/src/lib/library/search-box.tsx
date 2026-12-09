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
const SEARCH_DELAY_MS = 300;

/**
 * The library's search: it searches once typing pauses, or on Enter, and clears with the X or
 * Escape. `value` is the search the library shows (the URL's), which the box follows when it
 * changes some other way, like going back.
 */
export function SearchBox({
  value,
  onSearch,
}: {
  value: string | undefined;
  onSearch: (q: string | undefined) => void;
}) {
  const [text, setText] = useState(value ?? '');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Follows the URL, but not while the box only differs by what parseSearch trims, so typing a
  // space doesn't get it taken back.
  useEffect(() => {
    setText((current) =>
      parseSearch(current) === value ? current : (value ?? ''),
    );
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const search = (next: string) => {
    clearTimeout(timer.current);
    const q = parseSearch(next);
    if (q !== value) onSearch(q);
  };

  return (
    <InputGroup className="w-full sm:max-w-80">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        placeholder="Search titles and what's said"
        aria-label="Search your clips"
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
