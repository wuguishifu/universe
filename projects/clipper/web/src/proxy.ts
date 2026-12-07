import { createAccessProxy } from '@libs/web-auth/server';

/**
 * Everything needs a signed-in user with a `clipper` grant except share pages (`/clips/<id>`),
 * which link previews and people without accounts open. Their Convex queries decide what each
 * viewer sees (convex/clipper/share.ts). Their media links have a dot in them, so they skip this.
 */
export default createAccessProxy({
  app: 'clipper',
  protectedRoutes: (request) => !request.nextUrl.pathname.startsWith('/clips/'),
});

export const config = {
  // Everything except static files and Next's internals.
  matcher: ['/((?!.*\\..*|_next).*)', '/', '/(api|trpc)(.*)'],
};
