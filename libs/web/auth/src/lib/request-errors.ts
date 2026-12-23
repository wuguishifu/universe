import { ConvexError } from 'convex/values';

const MESSAGES: Record<string, string> = {
  email_required: 'Enter your email address.',
  invalid_email: "That doesn't look like an email address.",
  note_too_long: 'That note is too long. Shorten it and try again.',
  human_check_failed: "Couldn't check that you're a person. Try again.",
  too_many_requests:
    'There are too many requests waiting right now. Try again later.',
};

/** What to say when asking for access fails (convex/access/requests.ts). */
export function requestErrorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (typeof data === 'object' && data !== null && 'code' in data) {
      const message = MESSAGES[String(data.code)];
      if (message) return message;
    }
  }
  return "Couldn't send your request. Try again.";
}
