import { JanktmRequestError } from '../janktm-service/janktm-service-provider';

const MESSAGES: Partial<Record<string, string>> = {
  empty_title: 'Give it a title.',
  title_too_long: 'That title is too long.',
  invalid_date: "That date doesn't look right.",
  not_found: 'The album is gone.',
  unauthenticated: "You're signed out.",
};

/** What went wrong with an album edit (`create`, `update`), for a form to show. */
export function describeAlbumError(error: unknown): string {
  if (error instanceof JanktmRequestError) {
    const message = error.code && MESSAGES[error.code];
    if (message) return message;
    if (error.status === 403) return "This account can't change albums.";
  }
  return 'Something went wrong. Try again?';
}
