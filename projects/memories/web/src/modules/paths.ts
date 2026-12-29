export type SearchParams = Record<string, string | string[] | undefined>;

/** `?page=`, from 1. */
export function parsePage({ page }: SearchParams): number {
  const number = Number(typeof page === 'string' ? page : 1);
  return Number.isSafeInteger(number) && number >= 1 ? number : 1;
}

/** `path` with a `?page=`, unless it's the first, and any flags that are on (`?name=1`). */
export function withQuery(
  path: string,
  page = 1,
  flags: Record<string, boolean> = {},
): string {
  const query = new URLSearchParams();
  for (const [name, on] of Object.entries(flags)) {
    if (on) query.set(name, '1');
  }
  if (page > 1) query.set('page', String(page));
  return query.size > 0 ? `${path}?${query}` : path;
}
