import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { createORPCClient, ORPCError } from '@orpc/client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import { clipperRootRouter } from '@projects/clipper-contracts';
import type { ClipperClient } from '@projects/clipper-ui';

/**
 * What a call to clipper-service gives back. Errors are returned rather than thrown, because Next
 * hides a thrown error's message in production.
 */
export type Result<T extends object = object> =
  ({ ok: true } & T) | { ok: false; message: string };

/**
 * Calls clipper-service from a server component or action. `as: 'user'` acts as the signed-in user
 * (the service checks their token itself, so this app can't act as anyone it has no session for);
 * `as: 'viewer'` does too when someone's signed in, and is anonymous otherwise.
 */
export async function withClipperService<T extends object>(
  as: 'user' | 'viewer',
  call: (client: ClipperClient) => Promise<Result<T>>,
): Promise<Result<T>> {
  const token = (await convexAuthNextjsToken()) ?? null;
  if (as === 'user' && !token) {
    return { ok: false, message: 'Signed out. Sign in again.' };
  }
  try {
    return await call(clipperServiceClient(token));
  } catch (error) {
    if (error instanceof ORPCError) return failure(error);
    // Only the message: the error can carry the request's headers, tokens included.
    // eslint-disable-next-line no-console
    console.error(
      "Couldn't reach clipper-service:",
      error instanceof Error ? error.message : error,
    );
    return { ok: false, message: "Couldn't reach Clipper. Try again." };
  }
}

/** A client for clipper-service, as the user `convexToken` belongs to, or anonymous. */
export function clipperServiceClient(
  convexToken: string | null,
): ClipperClient {
  return createORPCClient(
    new OpenAPILink(clipperRootRouter, {
      url: clipperServiceUrl(),
      headers: serviceHeaders(convexToken),
    }),
  );
}

/** clipper-service's base URL (`CLIPPER_SERVICE_URL`), without a trailing slash. */
export function clipperServiceUrl(): string {
  return requireEnv('CLIPPER_SERVICE_URL').replace(/\/+$/, '');
}

/** The headers every call to clipper-service carries: the user's token, and Access's, if set. */
export function serviceHeaders(
  convexToken: string | null,
): Record<string, string> {
  const cfClientId = process.env.CF_ACCESS_CLIENT_ID;
  const cfClientSecret = process.env.CF_ACCESS_CLIENT_SECRET;
  return {
    ...(convexToken && { authorization: `Bearer ${convexToken}` }),
    // Optional Cloudflare Access service token, for a service behind Access.
    ...(cfClientId &&
      cfClientSecret && {
        'CF-Access-Client-Id': cfClientId,
        'CF-Access-Client-Secret': cfClientSecret,
      }),
  };
}

function failure({ status, message }: { status: number; message: string }): {
  ok: false;
  message: string;
} {
  if (status === 401) {
    return { ok: false, message: 'Your session expired. Sign in again.' };
  }
  if (status === 403) {
    return { ok: false, message: "This account doesn't have access to Clips." };
  }
  return { ok: false, message };
}

/**
 * Reads a server-only env var when it's needed rather than at import: `next build` imports route
 * modules to collect page data, without these set.
 */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} environment variable`);
  return value;
}
