import { type Convex, type Service, type Stack, unset } from '@libs/stack';

export interface FinanceWebDeps {
  service: Service;
  convex: Convex;
  /** Printed once the stack is up, e.g. the seeded accounts. */
  info?: () => Record<string, string>;
}

/** finance-web's dev server (`next dev`), with hot reload. */
export function financeWeb(
  s: Stack,
  { service, convex, info }: FinanceWebDeps,
): Service {
  const port = s.port(4204);
  return s.serve('finance-web', {
    port,
    info,
    // once the service's serve has rebuilt the libs they share, which `next dev` would read mid-way
    after: [service],
    // its `build` is the production build; `next dev` builds as pages are opened
    build: false,
    args: () => [`--port=${port.value}`],
    env: () => ({
      // only its server calls the service
      FINANCE_SERVICE_URL: service.url,
      NEXT_PUBLIC_CONVEX_URL: convex.url,
      NEXT_PUBLIC_CONVEX_SITE_URL: convex.siteUrl,
      // it calls the service directly, with nothing in front of it
      ...unset('CF_ACCESS_CLIENT_ID', 'CF_ACCESS_CLIENT_SECRET'),
    }),
  });
}
