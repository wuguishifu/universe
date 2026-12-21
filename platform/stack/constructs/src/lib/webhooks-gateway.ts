import type { Redis, SchemaEnv, Service, Stack } from '@libs/stack';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../../../webhooks-gateway/service/src/config/environment';

export interface WebhooksGateway {
  service: Service;
  /**
   * What an app that registers with it in development reads (`@platform/webhooks-gateway-client-nest`),
   * given the app's own address. Webhooks from outside never reach it, so registering is all it does.
   */
  clientEnv: (app: Service) => {
    WEBHOOKS_GATEWAY_SERVICE_URL: string;
    WEBHOOKS_GATEWAY_SERVICE_AUTH_TOKEN: string;
    SERVICE_BASE_URL: string;
  };
}

/** webhooks-gateway-service, which apps running in development register with. */
export function webhooksGateway(
  s: Stack,
  { redis }: { redis: Redis },
): WebhooksGateway {
  const port = s.port(3014);
  const apiToken = s.secret();
  const service = s.serve('webhooks-gateway-service', {
    port,
    env: (): SchemaEnv<typeof environmentSchema, 'PORT'> => ({
      PORT: port.value,
      API_TOKEN: apiToken,
      ...redis.env(),
    }),
  });
  return {
    service,
    clientEnv: (app) => ({
      WEBHOOKS_GATEWAY_SERVICE_URL: service.url,
      WEBHOOKS_GATEWAY_SERVICE_AUTH_TOKEN: apiToken,
      SERVICE_BASE_URL: app.url,
    }),
  };
}
