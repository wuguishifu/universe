import { ImagesIcon } from 'lucide-react';
import Link from 'next/link';

import { AccountMenu } from '../account/account-menu';
import { LIBRARY_PATH } from '../library/paths';

import { NavLink } from './nav-link';

/** The signed-in pages' header: the name, back to the albums, the two sections, and the account menu. */
export function AppHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <Link
          href="/albums"
          className="flex items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ImagesIcon className="size-5" />
          Memories
        </Link>
        <nav className="flex items-center gap-1">
          <NavLink href="/albums" label="Albums" />
          <NavLink href={LIBRARY_PATH} label="Library" />
        </nav>
        <div className="ml-auto">
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
