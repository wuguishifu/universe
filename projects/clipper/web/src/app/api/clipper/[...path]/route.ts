import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { type CommonORPCErrorCode, ORPCError } from '@orpc/client';
import type { NextRequest } from 'next/server';

import {
  clipperServiceUrl,
  serviceHeaders,
} from '../../../../modules/clipper-service/client';
import {
  isAllowedRequest,
  PROXY_PATH,
  serviceTarget,
} from '../../../../modules/clipper-service/forward';

/** The request headers that go on to the service. Cookies, above all, don't. */
const FORWARDED_HEADERS = ['accept', 'content-type'];

/**
 * clipper-service for the browser (the shared library and clip views), as the signed-in user, or
 * anonymous when signed out. `/api/clipper/api/library` goes to the service's `/api/library`; only
 * its `/api` routes are reachable. The service checks the token and decides what anyone can see.
 */
async function forward(request: NextRequest): Promise<Response> {
  const { pathname, search } = request.nextUrl;
  const host =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!isAllowedRequest(request.method, request.headers.get('origin'), host)) {
    return refuse('FORBIDDEN', 'Cross-site requests are refused.');
  }
  const target = serviceTarget(
    clipperServiceUrl(),
    pathname.slice(PROXY_PATH.length) + search,
  );
  if (!target) return refuse('NOT_FOUND', 'Not found');

  const headers = new Headers(
    serviceHeaders((await convexAuthNextjsToken()) ?? null),
  );
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  let response: Response;
  try {
    response = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.text() : undefined,
      signal: request.signal,
      cache: 'no-store',
    });
  } catch (error) {
    // Only the message: the error can carry the request's headers, tokens included.
    // eslint-disable-next-line no-console
    console.error(
      "Couldn't reach clipper-service:",
      error instanceof Error ? error.message : error,
    );
    return refuse('BAD_GATEWAY', "Couldn't reach Clipper. Try again.");
  }

  const contentType = response.headers.get('content-type');
  return new Response(response.body, {
    status: response.status,
    headers: {
      ...(contentType && { 'content-type': contentType }),
      // What comes back is the signed-in user's.
      'cache-control': 'no-store',
    },
  });
}

/** An error of this route's own, as the service sends its errors: the client reads no others. */
function refuse(code: CommonORPCErrorCode, message: string): Response {
  const error = new ORPCError(code, { message });
  return Response.json(error.toJSON(), {
    status: error.status,
    headers: { 'cache-control': 'no-store' },
  });
}

export {
  forward as DELETE,
  forward as GET,
  forward as HEAD,
  forward as PATCH,
  forward as POST,
  forward as PUT,
};
