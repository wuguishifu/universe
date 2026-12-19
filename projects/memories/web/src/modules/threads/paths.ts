export const THREADS_PATH = '/threads';

export function threadsHref(page = 1): string {
  return page > 1 ? `${THREADS_PATH}?page=${page}` : THREADS_PATH;
}

export function threadHref(threadId: string): string {
  return `${THREADS_PATH}/${threadId}`;
}

export function threadItemHref(threadId: string, itemId: string): string {
  return `${threadHref(threadId)}/${itemId}`;
}
