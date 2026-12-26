'use client';

import { createORPCClient } from '@orpc/client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import { clipperRootRouter } from '@projects/clipper-contracts';
import type { ClipperClient } from '@projects/clipper-ui';

import { PROXY_PATH } from './forward';

/**
 * clipper-service from the browser, through this app's proxy route, which adds the signed-in
 * user's token (app/api/clipper/[...path]/route.ts). The token never reaches the page.
 */
export const browserClipperClient: ClipperClient = createORPCClient(
  new OpenAPILink(clipperRootRouter, {
    // Read per call: this module is also loaded on the server, which has no location.
    url: () => `${window.location.origin}${PROXY_PATH}`,
  }),
);
