/**
 * Whether a request has every word of `search` somewhere in its email or note, even inside a word.
 * An empty search matches everything.
 */
export function matchesSearch(
  { email, note = '' }: { email: string; note?: string },
  search: string,
): boolean {
  const text = `${email}\n${note}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/**
 * The items on `page` (from 1), or on the last page there is when it's past the end, e.g. once the
 * only request on it has been approved.
 */
export function pageOf<T>(items: T[], page: number, pageSize: number) {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
  const start = (current - 1) * pageSize;
  return { page: current, pages, items: items.slice(start, start + pageSize) };
}
