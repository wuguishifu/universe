import type { Convex, Service, Stack } from '@libs/stack';

export interface MemoriesMobileDeps {
  service: Service;
  convex: Convex;
}

/**
 * Metro for memories-mobile (`expo start`), for a dev build already on the simulator
 * (`nx run-ios memories-mobile`). Every URL it hands the app is this machine's loopback address,
 * which the simulator shares and a phone can't reach.
 */
export function memoriesMobile(
  s: Stack,
  { service, convex }: MemoriesMobileDeps,
): Service {
  // the dev build looks for Metro on its default port
  const port = s.port(8081);
  return s.serve('memories-mobile', {
    name: 'metro',
    target: 'start',
    port,
    // its `build` is an EAS build
    build: false,
    args: () => [`--port=${port.value}`],
    env: () => ({
      // or the app takes its URLs from `.env.local`, even over these
      EXPO_NO_DOTENV: '1',
      EXPO_PUBLIC_MEMORIES_SERVICE_URL: service.url,
      EXPO_PUBLIC_CONVEX_URL: convex.url,
      EXPO_PUBLIC_CONVEX_SITE_URL: convex.siteUrl,
    }),
  });
}
