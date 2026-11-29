'use client';

import { useAuthActions } from '@convex-dev/auth/react';
import { useQuery } from 'convex/react';
import { LogOutIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

/** The signed-in user's initial, opening a menu with their email and "Sign out". */
export function AccountMenu() {
  const viewer = useQuery(api.users.viewer);
  const { signOut } = useAuthActions();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  const email = viewer?.email ?? null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account"
        className="flex size-8 items-center justify-center rounded-full bg-primary font-display text-sm font-bold text-primary-foreground uppercase outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {email?.[0] ?? ''}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          {email ?? 'Signed in'}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={signingOut}
          onSelect={async (e) => {
            // Keep the menu open on its spinner until we've left.
            e.preventDefault();
            setSigningOut(true);
            await signOut();
            router.replace('/sign-in');
          }}
        >
          {signingOut ? <Spinner /> : <LogOutIcon />}
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
