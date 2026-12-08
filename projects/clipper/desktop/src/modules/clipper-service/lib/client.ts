import {
  type ApiFetcher,
  ContractNoBody,
  initClient,
  validateResponse,
} from '@ts-rest/core';

import { clipperRootRouter } from '@projects/clipper-contracts';

import { serviceFetch } from './service-fetch';

export type ClipperServiceClient = typeof clipperService;

/**
 * ts-rest's own fetcher (`tsRestFetchApi`) with `serviceFetch` in place of `fetch`: JSON bodies are
 * parsed (and checked, when the route or call asks for it), text is left as text, and anything
 * else is a Blob.
 */
const api: ApiFetcher = async ({
  route,
  path,
  method,
  headers,
  body,
  validateResponse: validate,
  fetchOptions,
}) => {
  const response = await serviceFetch(path, {
    ...fetchOptions,
    method,
    headers,
    body,
  });
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/') && contentType.includes('json')) {
    const result = {
      status: response.status,
      body:
        route.responses[response.status] === ContractNoBody
          ? undefined
          : await response.json(),
    };
    const checked =
      (validate ?? route.validateResponseOnClient)
        ? validateResponse({ appRoute: route, response: result })
        : result;
    return {
      status: checked.status,
      body: checked.body,
      headers: response.headers,
    };
  }
  return {
    status: response.status,
    body: contentType.includes('text/')
      ? await response.text()
      : await response.blob(),
    headers: response.headers,
  };
};

/**
 * clipper-service, as the signed-in user, typed by its contract. Calls resolve with every status
 * the route declares (401 when signed out, 403 without a `clipper` grant), and reject only when
 * the service couldn't be reached.
 */
export const clipperService = initClient(clipperRootRouter, {
  baseUrl: '',
  api,
});
