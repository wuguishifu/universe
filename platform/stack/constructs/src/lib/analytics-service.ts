import type { Postgres, SchemaEnv, Service, Stack } from '@libs/stack';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../../../analytics/service/src/config/environment';

export interface AnalyticsServiceDeps {
  /** Where it keeps events (the `events` table). */
  postgres: Postgres;
}

export interface AnalyticsService {
  service: Service;
  /** What an app's `TrackingModule` reads, as the secrets path `platform/analytics/client` has it. */
  env: () => {
    ANALYTICS_SERVICE_BASE_URL: string;
    ANALYTICS_SERVICE_API_TOKEN: string;
  };
}

/** analytics-service, keeping events in the stack's own Postgres. */
export function analyticsService(
  s: Stack,
  { postgres }: AnalyticsServiceDeps,
): AnalyticsService {
  const port = s.port(3005);
  const apiToken = s.secret();

  const service = s.serve('analytics-service', {
    port,
    env: (): SchemaEnv<typeof environmentSchema, 'PORT'> => ({
      PORT: port.value,
      API_TOKEN: apiToken,
      ...postgres.env(),
    }),
  });
  return {
    service,
    env: () => ({
      ANALYTICS_SERVICE_BASE_URL: service.url,
      ANALYTICS_SERVICE_API_TOKEN: apiToken,
    }),
  };
}
