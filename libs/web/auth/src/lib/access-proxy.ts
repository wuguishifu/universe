import {
  convexAuthNextjsMiddleware,
  type ConvexAuthNextjsMiddlewareContext,
  createRouteMatcher,
  nextjsMiddlewareRedirect,
  type RouteMatcherParam,
} from '@convex-dev/auth/nextjs/server';
import { fetchQuery } from 'convex/nextjs';
import {
  type NextMiddleware,
  type NextRequest,
  NextResponse,
} from 'next/server';

import { api } from '@platform/convex-contracts';

import {
  type AccessApp,
  DEFAULT_HOME_PATH,
  DEFAULT_NO_ACCESS_PATH,
  DEFAULT_SIGN_IN_PATH,
  REDIRECT_PARAM,
  safeRedirectPath,
} from './paths';
import { isRejectedToken } from './rejected-token';

export type AccessProxyOptions = {
  /** The app to check the user's grant for. */
  app: AccessApp;
  /**
   * The routes that need access, as `createRouteMatcher` patterns (e.g. `['/album(.*)']`). Leave
   * unset to protect everything but the sign-in and no-access pages.
   */
  protectedRoutes?: RouteMatcherParam;
  signInPath?: string;
  noAccessPath?: string;
  /** Where to send someone after sign-in when they weren't heading anywhere. */
  homePath?: string;
  /** How long the auth cookies last. Defaults to 30 days. */
  cookieMaxAgeSeconds?: number;
};

/**
 * The `proxy.ts` default export for a Next app that signs in with Convex Auth:
 *
 *   export default createAccessProxy({ app: 'janktm', protectedRoutes: ['/album(.*)'] });
 *   export const config = { matcher: ['/((?!.*\\..*|_next).*)', '/', '/(api|trpc)(.*)'] };
 *
 * - Signed out on a protected page: to the sign-in page, which comes back after sign-in. A token
 *   Convex rejects counts as signed out; Convex failing to answer is still an error.
 * - Signed in without a grant for `app`: to the no-access page (<NoAccess />).
 * - On the sign-in or no-access page when that doesn't apply: back into the app.
 *
 * It also serves /api/auth, which Convex Auth's client signs in and refreshes through, keeping its
 * tokens in httpOnly cookies.
 *
 * This only gates pages. The app's Convex functions have to check the grant too (appQuery and
 * appMutation in convex/access/functions.ts), since anyone can call them directly.
 */
export function createAccessProxy({
  app,
  protectedRoutes,
  signInPath = DEFAULT_SIGN_IN_PATH,
  noAccessPath = DEFAULT_NO_ACCESS_PATH,
  homePath = DEFAULT_HOME_PATH,
  cookieMaxAgeSeconds = 60 * 60 * 24 * 30,
}: AccessProxyOptions): NextMiddleware {
  const isSignInPage = createRouteMatcher([signInPath]);
  const isNoAccessPage = createRouteMatcher([noAccessPath]);
  const isProtected = protectedRoutes
    ? createRouteMatcher(protectedRoutes)
    : () => true;

  const proxy = convexAuthNextjsMiddleware(
    async (request, { convexAuth }) => {
      if (isSignInPage(request)) {
        const status = await accessStatus(app, convexAuth);
        if (status === 'signedOut') return signedOutResponse(request);
        if (status === 'noAccess') {
          return nextjsMiddlewareRedirect(request, noAccessPath);
        }
        const redirectTo = request.nextUrl.searchParams.get(REDIRECT_PARAM);
        return nextjsMiddlewareRedirect(
          request,
          safeRedirectPath(redirectTo, homePath),
        );
      }

      if (isNoAccessPage(request)) {
        const status = await accessStatus(app, convexAuth);
        if (status === 'signedOut') {
          return signedOutResponse(request, signInPath);
        }
        if (status === 'ok') {
          return nextjsMiddlewareRedirect(request, homePath);
        }
        return undefined;
      }

      if (!isProtected(request)) return undefined;

      const status = await accessStatus(app, convexAuth);
      if (status === 'signedOut') {
        const { pathname, search } = request.nextUrl;
        const params = new URLSearchParams({
          [REDIRECT_PARAM]: pathname + search,
        });
        return signedOutResponse(request, `${signInPath}?${params}`);
      }
      if (status === 'noAccess') {
        return nextjsMiddlewareRedirect(request, noAccessPath);
      }
      return undefined;
    },
    { cookieConfig: { maxAge: cookieMaxAgeSeconds } },
  );
  return async (request, event) => restoreRedirect(await proxy(request, event));
}

/**
 * When Convex Auth changes the cookies (it refreshed the token, or couldn't), it rebuilds the
 * response as one that carries on to the page and keeps only its headers. A redirect would then
 * show the page it leads away from, so this makes it a redirect again.
 */
function restoreRedirect(response: Awaited<ReturnType<NextMiddleware>>) {
  if (
    !response?.headers.has('location') ||
    !response.headers.has('x-middleware-next')
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.delete('x-middleware-next');
  return new Response(null, { status: 307, headers });
}

/** The middleware has already refreshed the token if it needed to, so one query settles it. */
async function accessStatus(
  app: AccessApp,
  convexAuth: ConvexAuthNextjsMiddlewareContext,
) {
  const token = await convexAuth.getToken();
  if (!token) return 'signedOut';
  try {
    const { status } = await fetchQuery(
      api.access.viewer.status,
      { app },
      { token },
    );
    return status;
  } catch (error) {
    if (!isRejectedToken(error)) throw error;
    // Keys that don't match the deployment's would sign everyone out, with nothing else to say why.
    // eslint-disable-next-line no-console
    console.warn('Convex rejected the auth token:', error);
    return 'signedOut';
  }
}

/** Convex Auth's session cookies, which have the prefix everywhere but on localhost. */
const SESSION_COOKIE = /^(__Host-)?__convexAuth(JWT|RefreshToken)$/;

/**
 * Carries on to the page, or to `redirectTo`, without any session cookies that are left. Convex
 * Auth sends the token it finds along with the next sign-in, so one that Convex rejects would fail
 * that too.
 */
function signedOutResponse(request: NextRequest, redirectTo?: string) {
  const stale = request.cookies
    .getAll()
    .filter(({ name }) => SESSION_COOKIE.test(name));
  // Before the response copies the request's headers, so the page doesn't render with them either.
  for (const { name } of stale) request.cookies.delete(name);

  const response = redirectTo
    ? nextjsMiddlewareRedirect(request, redirectTo)
    : NextResponse.next({ request: { headers: request.headers } });
  for (const { name } of stale) {
    response.cookies.set(name, '', {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      // Browsers ignore a `__Host-` cookie without it, even one that's being deleted.
      secure: name.startsWith('__Host-'),
      maxAge: 0,
    });
  }
  return response;
}
