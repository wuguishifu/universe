import { ConvexError } from 'convex/values';

const MESSAGES: Partial<Record<string, string>> = {
  empty_title: 'Give it a title.',
  title_too_long: 'That title is too long.',
  invalid_date: "That date doesn't look right.",
  not_found: 'The album is gone.',
  unauthenticated: "You're signed out.",
  forbidden: "You can't change albums.",
};

/** What went wrong with an album mutation (`create`, `setCreatedAt`), for a form to show. */
export function describeAlbumError(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    const code =
      typeof data === 'object' && data !== null && 'code' in data
        ? data.code
        : undefined;
    const message = typeof code === 'string' && MESSAGES[code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
