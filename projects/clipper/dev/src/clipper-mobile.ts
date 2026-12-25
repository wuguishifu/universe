import type { Convex, Service, Stack } from '@libs/stack';

export interface ClipperMobileDeps {
  service: Service;
  convex: Convex;
  /** Where share links point. */
  web: Service;
}

/**
 * Metro for clipper-mobile (`expo start`), for a dev build already on the simulator
 * (`nx run-ios clipper-mobile`). Every URL it hands the app is this machine's loopback address,
 * which the simulator shares and a phone can't reach.
 */
export function clipperMobile(
  s: Stack,
  { service, convex, web }: ClipperMobileDeps,
): Service {
  // the dev build looks for Metro on its default port
  const port = s.port(8081);
  return s.serve('clipper-mobile', {
    name: 'metro',
    target: 'start',
    port,
    // its `build` is an EAS build
    build: false,
    args: () => [`--port=${port.value}`],
    env: () => ({
      // or the app takes its URLs from `.env.local`, even over these
      EXPO_NO_DOTENV: '1',
      EXPO_PUBLIC_CLIPPER_SERVICE_URL: service.url,
      EXPO_PUBLIC_CLIPPER_WEB_URL: web.url,
      EXPO_PUBLIC_CONVEX_URL: convex.url,
      EXPO_PUBLIC_CONVEX_SITE_URL: convex.siteUrl,
    }),
  });
}
