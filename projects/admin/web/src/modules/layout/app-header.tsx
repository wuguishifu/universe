'use client';

import { useAuthActions } from '@convex-dev/auth/react';
import { useQuery } from 'convex/react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

import { Badge, Button } from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

const PAGES = [
  { href: '/', label: 'Users' },
  { href: '/requests', label: 'Requests' },
];

export function AppHeader() {
  const router = useRouter();
  const { signOut } = useAuthActions();
  const viewer = useQuery(api.users.viewer);
  const pathname = usePathname();
  const waiting = useQuery(api.access.admin.pendingRequestCount) ?? 0;

  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-4xl items-center gap-3 px-6 sm:gap-6">
        <span className="text-sm font-semibold">Admin</span>
        <nav className="flex items-center gap-1">
          {PAGES.map(({ href, label }) => (
            <Button
              key={href}
              asChild
              size="sm"
              variant={pathname === href ? 'secondary' : 'ghost'}
            >
              <Link
                href={href}
                aria-current={pathname === href ? 'page' : undefined}
              >
                {label}
                {href === '/requests' && waiting > 0 && (
                  <Badge>
                    {waiting}
                    <span className="sr-only"> waiting</span>
                  </Badge>
                )}
              </Link>
            </Button>
          ))}
        </nav>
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
