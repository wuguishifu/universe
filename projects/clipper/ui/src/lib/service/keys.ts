import { createQueryKeys } from '@lukemorales/query-key-factory';

import type { LibraryFilter, LibraryQuery } from '@projects/clipper-contracts';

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
      filters: (query: LibraryFilter) => [query],
    },
  },
  share: (cutId: string) => [cutId],
  transcript: (cutId: string) => [cutId],
});
