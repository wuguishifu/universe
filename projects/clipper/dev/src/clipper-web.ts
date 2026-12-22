import {
  type Convex,
  type External,
  type Service,
  type Stack,
  unset,
} from '@libs/stack';

export interface ClipperWebDeps {
  service: Service;
  convex: Convex;
  /** For its downloads page, which works without one until GitHub's rate limit. */
  github: External<'GITHUB_TOKEN'>;
  /** Printed once the stack is up, e.g. the seeded accounts. */
  info?: () => Record<string, string>;
}

/** clipper-web's dev server (`next dev`), with hot reload. */
export function clipperWeb(
  s: Stack,
  { service, convex, github, info }: ClipperWebDeps,
): Service {
  const port = s.port(4206);
  const revalidateToken = s.secret();
  return s.serve('clipper-web', {
    port,
    info,
    // once the service's serve has rebuilt the libs they share, which `next dev` would read mid-way
    after: [service],
    // its `build` is the production build; `next dev` builds as pages are opened
    build: false,
    args: () => [`--port=${port.value}`],
    env: () => ({
      // the browser calls it through clipper-web, never directly
      CLIPPER_SERVICE_URL: service.url,
      NEXT_PUBLIC_CONVEX_URL: convex.url,
      NEXT_PUBLIC_CONVEX_SITE_URL: convex.siteUrl,
      RELEASES_REVALIDATE_TOKEN: revalidateToken,
      ...github.env(),
      // share pages link cuts' media at their presigned URLs, with no embed service in front
      ...unset(
        'MEDIA_BASE_URL',
        'CF_ACCESS_CLIENT_ID',
        'CF_ACCESS_CLIENT_SECRET',
      ),
    }),
  });
}
