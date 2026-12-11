import type { Metadata } from 'next';

import { desktopScheme } from '../../modules/desktop-sign-in/desktop-scheme';
import { OpenInClipper } from '../../modules/desktop-sign-in/open-in-clipper';

export const metadata: Metadata = { title: 'Sign in to Clipper' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Where clipper-desktop's **Sign in with web** opens, with its challenge in `?challenge=` and the
 * link scheme it's registered for in `?scheme=` (`clipper-dev` for a dev build). Signed
 * out, the proxy sends people to sign in first and back here after. See
 * platform/convex/app/convex/access/desktopSignIn.ts for how the code it hands Clipper works.
 */
export default async function DesktopSignInPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const { challenge, scheme } = await searchParams;
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <OpenInClipper
        challenge={typeof challenge === 'string' ? challenge : null}
        scheme={desktopScheme(scheme)}
      />
    </main>
  );
}
