import type { FunctionArgs } from 'convex/server';

import type { api } from '@platform/convex-contracts';

/** An app users get grants for (platform/convex/app/convex/access/apps.ts). */
export type ConvexApp = FunctionArgs<typeof api.access.viewer.status>['app'];

export type ConvexAuthConfig = {
  /** The deployment's URL, for checking grants. */
  convexUrl: string;
  /** Convex Auth's JWT issuer (CONVEX_SITE_URL); its JWKS is at /.well-known/jwks.json. */
  convexSiteUrl: string;
  /** The grant every request needs. */
  app: ConvexApp;
};

export const CONVEX_AUTH_CONFIG = Symbol('CONVEX_AUTH_CONFIG');
