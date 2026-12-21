import {
  type Convex,
  type Port,
  type Service,
  type Stack,
  unset,
} from '@libs/stack';

export interface JanktmWebDeps {
  /** Picked by the stack, since janktm-service needs its origin too. */
  port: Port;
  service: Service;
  convex: Convex;
  /** Printed once the stack is up, e.g. the seeded accounts. */
  info?: () => Record<string, string>;
}

/** janktm-web's dev server (`next dev`), with hot reload. */
export function janktmWeb(
  s: Stack,
  { port, service, convex, info }: JanktmWebDeps,
): Service {
  return s.serve('janktm-web', {
    port,
    info,
    // once the service's serve has rebuilt the libs they share, which `next dev` would read mid-way
    after: [service],
    // its `build` is the production build; `next dev` builds as pages are opened
    build: false,
    args: () => [`--port=${port.value}`],
    env: () => ({
      // the browser calls it for the album; the server for search and an item's page
      NEXT_PUBLIC_JANKTM_SERVICE_URL: service.url,
      JANKTM_SERVICE_URL: service.url,
      NEXT_PUBLIC_CONVEX_URL: convex.url,
      NEXT_PUBLIC_CONVEX_SITE_URL: convex.siteUrl,
      // it calls the service directly, with nothing in front of it
      ...unset('CF_ACCESS_CLIENT_ID', 'CF_ACCESS_CLIENT_SECRET'),
    }),
  });
}

/** Where a browser on this machine opens it, which is the origin janktm-service allows. */
export function webOrigin(port: Port): string {
  return `http://localhost:${port.value}`;
}
