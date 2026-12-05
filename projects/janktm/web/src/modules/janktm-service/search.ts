import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { z } from 'zod';

import type {
  SearchChannel,
  SearchHit,
  SearchImageHit,
  SearchImagesQuery,
  SearchMessagesQuery,
} from '@projects/janktm-contracts';

import { janktmServiceClient } from './janktm-service-client';

/** Errors are returned rather than thrown, because Next hides a thrown error's message in production. */
export type Loaded<T extends object> =
  ({ ok: true } & T) | { ok: false; message: string };

/** The messages closest to `query.q`, each with the messages around it. */
export function loadSearch(
  query: SearchMessagesQuery,
): Promise<Loaded<{ hits: SearchHit[] }>> {
  return withJanktmService(async (client) => {
    const response = await client.search.messages({ query });
    return response.status === 200
      ? { ok: true, hits: response.body.hits }
      : failure(response);
  });
}

/** The images closest to `query.q`, each with its message and the messages around it. */
export function loadImageSearch(
  query: SearchImagesQuery,
): Promise<Loaded<{ hits: SearchImageHit[] }>> {
  return withJanktmService(async (client) => {
    const response = await client.search.images({ query });
    return response.status === 200
      ? { ok: true, hits: response.body.hits }
      : failure(response);
  });
}

/** The channels search can be narrowed to. */
export function loadSearchChannels(): Promise<
  Loaded<{ channels: SearchChannel[] }>
> {
  return withJanktmService(async (client) => {
    const response = await client.search.channels();
    return response.status === 200
      ? { ok: true, channels: response.body.channels }
      : failure(response);
  });
}

async function withJanktmService<T extends object>(
  call: (client: ReturnType<typeof janktmServiceClient>) => Promise<Loaded<T>>,
): Promise<Loaded<T>> {
  const token = await convexAuthNextjsToken();
  if (!token) return { ok: false, message: 'Signed out. Sign in again.' };
  try {
    return await call(janktmServiceClient(token));
  } catch (error) {
    // Only the message: the error can carry the request's headers, tokens included.
    // eslint-disable-next-line no-console
    console.error(
      "Couldn't reach janktm-service:",
      error instanceof Error ? error.message : error,
    );
    return { ok: false, message: "Couldn't reach search. Try again shortly." };
  }
}

const errorBodySchema = z.object({ message: z.string() });

function failure(response: { status: number; body: unknown }): {
  ok: false;
  message: string;
} {
  if (response.status === 401) {
    return { ok: false, message: 'Your session expired. Sign in again.' };
  }
  if (response.status === 403) {
    return { ok: false, message: "This account doesn't have access to Jank™." };
  }
  const body = errorBodySchema.safeParse(response.body);
  return {
    ok: false,
    message: body.success
      ? body.data.message
      : `Search failed (${response.status})`,
  };
}
