import { createAccessProxy } from '@libs/web-auth/server';

/**
 * Everything needs a signed-in user with a `clipper` grant except share pages (`/clips/<id>`),
 * which link previews and people without accounts open, and the route the browser reaches
 * clipper-service through (`/api/clipper/`), which share pages load from too. clipper-service
 * decides what each viewer sees of those. Share pages' media links have a dot in them, so they
 * skip this. `/api/releases/` is called by the release workflow, which checks its own token.
 */
export default createAccessProxy({
  app: 'clipper',
  protectedRoutes: (request) => {
    const { pathname } = request.nextUrl;
    return (
      !pathname.startsWith('/clips/') &&
      !pathname.startsWith('/api/clipper/') &&
      !pathname.startsWith('/api/releases/')
    );
  },
});

export const config = {
  // Everything except static files and Next's internals.
  matcher: ['/((?!.*\\..*|_next).*)', '/', '/(api|trpc)(.*)'],
};
