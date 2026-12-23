import { ConvexError } from 'convex/values';

/**
 * Cloudflare Turnstile, which checks that a person is there without an account to go by. The page
 * shows a widget (TURNSTILE_SITE_KEY) that gives it a token, which is good for one check here
 * (TURNSTILE_SECRET_KEY). Cloudflare only lets the widget run on the domains it's set up for.
 */
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const TIMEOUT_MS = 10_000;

/** The most characters a token has. */
const MAX_TOKEN_LENGTH = 2048;

/** Throws `human_check_failed` unless Cloudflare vouches for `token`. Needs an action's `fetch`. */
export async function requireHuman(token: string): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    throw new Error('TURNSTILE_SECRET_KEY is not set on this deployment');
  }
  const passed =
    token !== '' &&
    token.length <= MAX_TOKEN_LENGTH &&
    (await verify(secret, token));
  if (!passed) throw new ConvexError({ code: 'human_check_failed' as const });
}

async function verify(secret: string, token: string): Promise<boolean> {
  try {
    const response = await fetch(VERIFY_URL, {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const result: unknown = await response.json();
    if (isRecord(result) && result.success === true) return true;
    // A wrong secret looks the same to the visitor as a bad token, so say which it was here.
    // eslint-disable-next-line no-console
    console.warn('Turnstile refused a token:', result);
    return false;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("Couldn't check a Turnstile token:", error);
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
