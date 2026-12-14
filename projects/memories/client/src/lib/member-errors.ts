import { ServiceRequestError } from '@libs/photos-library-client';

const MESSAGES: Partial<Record<string, string>> = {
  not_owner: "Only the album's owner can change who it's shared with.",
  owner: "The album's owner can't be removed.",
  not_found: 'The album is gone.',
  unauthenticated: "You're signed out.",
};

/** What went wrong with an album's members (listing, adding, removing, leaving), to show. */
export function describeMemberError(error: unknown): string {
  if (error instanceof ServiceRequestError) {
    const message = error.code && MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
