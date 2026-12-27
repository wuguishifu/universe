import type { Metadata } from 'next';

import { REDIRECT_PARAM, safeRedirectPath, SignInForm } from '@libs/web-auth';

import { LIBRARY_PATH } from '../../modules/library/paths';

export const metadata: Metadata = { title: 'Sign in · Memories' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const redirectTo = safeRedirectPath(
    (await searchParams)[REDIRECT_PARAM],
    LIBRARY_PATH,
  );
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <SignInForm appName="Memories" redirectTo={redirectTo} />
    </main>
  );
}
