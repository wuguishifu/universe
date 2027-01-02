'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/** A link in the header, marked while its section is open. */
export function NavLink({
  href,
  label,
  phoneIcon,
}: {
  href: string;
  label: string;
  /** Shown instead of the label on a phone. */
  phoneIcon?: ReactNode;
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'rounded-md px-2 py-1.5 text-sm font-medium outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-2.5',
        active ? 'bg-muted text-foreground' : 'text-muted-foreground',
      )}
    >
      {phoneIcon ? (
        <>
          <span className="sm:hidden">{phoneIcon}</span>
          <span className="max-sm:sr-only">{label}</span>
        </>
      ) : (
        label
      )}
    </Link>
  );
}
