'use client';

import { useAuthActions } from '@convex-dev/auth/react';
import { useConvexAuth, useQuery } from 'convex/react';
import {
  DownloadIcon,
  LogOutIcon,
  ScissorsIcon,
  SettingsIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import {
  Avatar,
  AvatarFallback,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

/**
 * The site's header: its name, back to the library, the originals, the downloads page and the
 * account menu (with settings). Share pages show it to people who aren't signed in too, without
 * the last three (they need an account, like the library).
 */
export function AppHeader() {
  const { isAuthenticated } = useConvexAuth();
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-3 px-4 sm:px-6">
        <Link
          href="/"
          className="rounded-md text-base font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Clips
        </Link>
        {isAuthenticated && (
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" asChild>
              <Link href="/originals">
                <ScissorsIcon />
                Originals
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/downloads">
                <DownloadIcon />
                Download Clipper
              </Link>
            </Button>
            <AccountMenu />
          </div>
        )}
      </div>
    </header>
  );
}

/** The signed-in user's initial, opening a menu with their email, settings and "Sign out". */
function AccountMenu() {
  const viewer = useQuery(api.users.viewer);
  const { signOut } = useAuthActions();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const email = viewer?.email ?? null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Account">
          <Avatar className="size-7">
            <AvatarFallback className="uppercase">
              {email?.[0] ?? ''}
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          {email ?? 'Signed in'}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <SettingsIcon />
            Settings
          </Link>
        </DropdownMenuItem>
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
