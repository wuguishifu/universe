import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

import type { LibraryListView } from '@projects/clipper-client';

type LibraryViewState = {
  view: LibraryListView;
  /** Changes part of the view; the rest stays. */
  change: (change: Partial<LibraryListView>) => void;
};

const LibraryViewContext = createContext<LibraryViewState | null>(null);

const EVERYTHING: LibraryListView = { order: 'desc' };

/** What the library shows, shared by the list and the filters sheet over it. */
export function LibraryViewProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState(EVERYTHING);
  const change = useCallback(
    (next: Partial<LibraryListView>) =>
      setView((current) => ({ ...current, ...next })),
    [],
  );
  const state = useMemo(() => ({ view, change }), [view, change]);
  return (
    <LibraryViewContext.Provider value={state}>
      {children}
    </LibraryViewContext.Provider>
  );
}

export function useLibraryView(): LibraryViewState {
  const state = useContext(LibraryViewContext);
  if (!state) {
    throw new Error('useLibraryView needs a LibraryViewProvider above it');
  }
  return state;
}

/** Clears what the filters sheet sets, keeping the search. */
export const NO_FILTERS: Partial<LibraryListView> = {
  game: undefined,
  category: undefined,
  order: EVERYTHING.order,
  exact: undefined,
};

/**
 * Whether the filters sheet has anything set, for its button to show. Exact words only means
 * something in a search, and the order only outside one, so each is kept but not counted while the
 * sheet doesn't show it.
 */
export function hasFilters(view: LibraryListView): boolean {
  return (
    view.game !== undefined ||
    view.category !== undefined ||
    (view.q === undefined
      ? view.order !== EVERYTHING.order
      : view.exact === true)
  );
}
