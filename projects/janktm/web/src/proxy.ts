import { createAccessProxy } from '@libs/web-auth/server';

/**
 * Game night stays public (a party's code is its only gate). The album and search need a signed-in
 * user with a `janktm` grant, and so do the album's convex queries (convex/album/auth.ts) and
 * janktm-service's search routes.
 */
export default createAccessProxy({
  app: 'janktm',
  protectedRoutes: ['/album(.*)', '/search(.*)'],
  homePath: '/album',
});

export const config = {
  // Everything except static files and Next's internals.
  matcher: ['/((?!.*\\..*|_next).*)', '/', '/(api|trpc)(.*)'],
};
