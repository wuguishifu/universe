import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import { thermoRootRouter } from '@projects/thermo-automation-contracts';

/**
 * Same origin: the service serves this page, and the Vite dev server proxies /api to it. A call
 * gives back the response's body, or throws an error with the API's message.
 */
export const api: JsonifiedClient<
  ContractRouterClient<typeof thermoRootRouter>
> = createORPCClient(
  new OpenAPILink(thermoRootRouter, { url: window.location.origin }),
);
