'use client';

import { useAuthActions } from '@convex-dev/auth/react';
import { useQuery } from 'convex/react';
import { useRouter } from 'next/navigation';

import { Button } from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

export function AppHeader() {
  const router = useRouter();
  const { signOut } = useAuthActions();
  const viewer = useQuery(api.users.viewer);

  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-4xl items-center gap-6 px-6">
        <span className="text-sm font-semibold">Admin</span>
        <div className="ml-auto flex items-center gap-3">
          {viewer?.email && (
            <span className="hidden text-sm text-muted-foreground sm:inline">
              {viewer.email}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await signOut();
              router.replace('/sign-in');
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    </header>
  );
}
