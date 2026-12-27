import { ORPCError } from '@orpc/client';

const MESSAGES: Partial<Record<string, string>> = {
  empty_title: 'Give it a title.',
  title_too_long: 'That title is too long.',
  invalid_date: "That date doesn't look right.",
  not_found: 'The album is gone.',
  UNAUTHORIZED: "You're signed out.",
};

/** Whether what was asked for is gone, or was never there for this user. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ORPCError && error.status === 404;
}

/** What went wrong with an album edit (`create`, `update`), for a form to show. */
export function describeAlbumError(error: unknown): string {
  if (error instanceof ORPCError) {
    const message = MESSAGES[error.code];
    if (message) return message;
    if (error.status === 403) return "This account can't change albums.";
  }
  return 'Something went wrong. Try again?';
}
