import { HeartIcon, ImagesIcon } from 'lucide-react';
import Link from 'next/link';

import { AccountMenu } from '../account/account-menu';
import { ALBUMS_PATH } from '../albums/paths';
import { COLLECTIONS_PATH } from '../collections/paths';
import { FAVORITES_PATH, LIBRARY_PATH } from '../library/paths';

import { NavLink } from './nav-link';

/** The signed-in pages' header: the name, back to the library, the sections, and the account menu. */
export function AppHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <Link
          href={LIBRARY_PATH}
          className="flex items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ImagesIcon className="size-5" />
          {/* The sections need the room on a phone. */}
          <span className="max-sm:sr-only">Memories</span>
        </Link>
        <nav className="flex items-center sm:gap-1">
          <NavLink href={LIBRARY_PATH} label="Library" />
          {/* Only its heart on a phone, where the names don't all fit. */}
          <NavLink
            href={FAVORITES_PATH}
            label="Favorites"
            phoneIcon={<HeartIcon className="size-5" />}
          />
          <NavLink href={ALBUMS_PATH} label="Albums" />
          <NavLink href={COLLECTIONS_PATH} label="Collections" />
        </nav>
        <div className="ml-auto">
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
