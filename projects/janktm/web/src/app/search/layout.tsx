import type { Metadata } from 'next';

import { AppHeader } from '../../modules/layout/app-header';

export const metadata: Metadata = { title: 'Search · Jank™' };

/** Behind sign-in with a `janktm` grant (see proxy.ts). */
export default function SearchLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-dvh">
      <AppHeader section={{ label: 'Search', href: '/search' }} />
      {children}
    </div>
  );
}
