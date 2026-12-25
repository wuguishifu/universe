import { createQueryKeys } from '@lukemorales/query-key-factory';

import type {
  LibraryFilter,
  LibraryQuery,
  OriginalsQuery,
} from '@projects/clipper-contracts';

/**
 * The query keys the clipper hooks use, all under `['clipper']`. An app invalidates through these
 * when it learns something changed (`clipperKeys.library.queryKey` when new cuts are ready, say),
 * or resets everything with `clipperKeys._def`.
 */
export const clipperKeys = createQueryKeys('clipper', {
  library: {
    queryKey: null,
    contextQueries: {
      page: (query: LibraryQuery) => [query],
      /** Every page loaded so far, for a list that loads more as it scrolls. */
      infinite: (query: LibraryQuery) => [query],
      filters: (query: LibraryFilter) => [query],
    },
  },
  /** Another user, and their public cuts. */
  user: (userId: string) => ({
    queryKey: [userId],
    contextQueries: {
      profile: null,
      cuts: (query: LibraryQuery) => [query],
      filters: (query: LibraryFilter) => [query],
    },
  }),
  share: (cutId: string) => [cutId],
  transcript: (cutId: string) => [cutId],
  originals: {
    queryKey: null,
    contextQueries: {
      page: (query: OriginalsQuery) => [query],
      games: null,
      detail: (clipId: string) => [clipId],
    },
  },
  /**
   * The URL an original plays from. Apart from `originals`, so loading those again never swaps the
   * video's URL (and reloads it) while it's being edited.
   */
  originalUrl: (clipId: string) => [clipId],
  /** The signed-in user's settings. */
  settings: null,
  /** Games' icons, by their names, sorted. */
  gameIcons: (names: string[]) => [names],
  /** What's on the user's device (see ClipperLocalProvider). */
  local: {
    queryKey: null,
    contextQueries: {
      originals: null,
      cuts: null,
    },
  },
});
