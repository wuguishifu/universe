import type { Convex, Port, Service, Stack } from '@libs/stack';

export interface MemoriesWebDeps {
  /** Picked by the stack, since memories-service needs its origin too. */
  port: Port;
  service: Service;
  convex: Convex;
  /** Printed once the stack is up, e.g. the seeded accounts. */
  info?: () => Record<string, string>;
}

/** memories-web's dev server (`next dev`), with hot reload. */
export function memoriesWeb(
  s: Stack,
  { port, service, convex, info }: MemoriesWebDeps,
): Service {
  return s.serve('memories-web', {
    port,
    info,
    // its `build` is the production build; `next dev` builds as pages are opened
    build: false,
    args: () => [`--port=${port.value}`],
    env: () => ({
      NEXT_PUBLIC_MEMORIES_SERVICE_URL: service.url,
      NEXT_PUBLIC_CONVEX_URL: convex.url,
      NEXT_PUBLIC_CONVEX_SITE_URL: convex.siteUrl,
    }),
  });
}

/** Where a browser on this machine opens it, which is the origin memories-service allows. */
export function webOrigin(port: Port): string {
  return `http://localhost:${port.value}`;
}
