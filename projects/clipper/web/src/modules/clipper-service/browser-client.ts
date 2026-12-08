'use client';

import { initClient } from '@ts-rest/core';

import { clipperRootRouter } from '@projects/clipper-contracts';

import { PROXY_PATH } from './forward';

/**
 * clipper-service from the browser, through this app's proxy route, which adds the signed-in
 * user's token (app/api/clipper/[...path]/route.ts). The token never reaches the page.
 */
export const browserClipperClient = initClient(clipperRootRouter, {
  baseUrl: PROXY_PATH,
});
