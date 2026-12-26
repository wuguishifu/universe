import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { ORPCError } from '@orpc/client';

import type {
  SearchChannel,
  SearchHit,
  SearchImageHit,
  SearchImagesQuery,
  SearchMessagesQuery,
} from '@projects/janktm-contracts';

import {
  type JanktmServiceClient,
  janktmServiceClient,
} from './janktm-service-client';

/** Errors are returned rather than thrown, because Next hides a thrown error's message in production. */
export type Loaded<T extends object> =
  ({ ok: true } & T) | { ok: false; message: string };

/** The messages closest to `query.q`, each with the messages around it. */
export function loadSearch(
  query: SearchMessagesQuery,
): Promise<Loaded<{ hits: SearchHit[] }>> {
  return withJanktmService((client) => client.search.messages({ query }));
}

/** The images closest to `query.q`, each with its message and the messages around it. */
export function loadImageSearch(
  query: SearchImagesQuery,
): Promise<Loaded<{ hits: SearchImageHit[] }>> {
  return withJanktmService((client) => client.search.images({ query }));
}

/** The channels search can be narrowed to. */
export function loadSearchChannels(): Promise<
  Loaded<{ channels: SearchChannel[] }>
> {
  return withJanktmService((client) => client.search.channels());
}

async function withJanktmService<T extends object>(
  call: (client: JanktmServiceClient) => Promise<T>,
): Promise<Loaded<T>> {
  const token = await convexAuthNextjsToken();
  if (!token) return { ok: false, message: 'Signed out. Sign in again.' };
  try {
    return { ok: true, ...(await call(janktmServiceClient(token))) };
  } catch (error) {
    if (error instanceof ORPCError) return failure(error);
    // Only the message: the error can carry the request's headers, tokens included.
    // eslint-disable-next-line no-console
    console.error(
      "Couldn't reach janktm-service:",
      error instanceof Error ? error.message : error,
    );
    return { ok: false, message: "Couldn't reach search. Try again shortly." };
  }
}

function failure({ status, message }: { status: number; message: string }): {
  ok: false;
  message: string;
} {
  if (status === 401) {
    return { ok: false, message: 'Your session expired. Sign in again.' };
  }
  if (status === 403) {
    return { ok: false, message: "This account doesn't have access to Jank™." };
  }
  return { ok: false, message };
}
