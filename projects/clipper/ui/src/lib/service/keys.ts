/**
 * The query keys the clipper hooks use. An app invalidates through these when it learns something
 * changed (`clipperKeys.library()` when new cuts are ready, say), or clears `clipperKeys.all`.
 */
export const clipperKeys = {
  all: ['clipper'] as const,
  library: () => [...clipperKeys.all, 'library'] as const,
  libraryPage: (query: object) =>
    [...clipperKeys.library(), 'page', query] as const,
  libraryFilters: (query: object) =>
    [...clipperKeys.library(), 'filters', query] as const,
  shares: () => [...clipperKeys.all, 'share'] as const,
  share: (cutId: string) => [...clipperKeys.shares(), cutId] as const,
};
