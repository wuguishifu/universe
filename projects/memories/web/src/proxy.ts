import { createAccessProxy } from '@libs/web-auth/server';

import { LIBRARY_PATH } from './modules/library/paths';

/**
 * Everything but sign-in needs a signed-in user with a `memories` grant, and so do
 * memories-service's routes, which check it themselves.
 */
export default createAccessProxy({ app: 'memories', homePath: LIBRARY_PATH });

export const config = {
  // Everything except static files and Next's internals.
  matcher: ['/((?!.*\\..*|_next).*)', '/', '/(api|trpc)(.*)'],
};
