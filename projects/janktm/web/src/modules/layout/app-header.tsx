import Link from 'next/link';

import { AccountMenu } from '../account/account-menu';
import { Wordmark } from '../brand/logo';

/** The signed-in pages' header: the wordmark, the section you're in, and the account menu. */
export function AppHeader({
  section,
}: {
  section: { label: string; href: string };
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <Link
          href="/"
          className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Wordmark className="text-2xl" />
        </Link>
        <span className="text-muted-foreground/60">/</span>
        <Link
          href={section.href}
          className="font-display text-lg font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {section.label}
        </Link>
        <div className="ml-auto">
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
