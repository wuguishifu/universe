import { cn } from 'cn';
import {
  ArrowLeft,
  Cloud,
  Gamepad2,
  type LucideIcon,
  SlidersHorizontal,
  UserRound,
  Video,
  Volume2,
} from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';

import { Button } from '@libs/web-ui';

const pages: { path: string; label: string; icon: LucideIcon }[] = [
  { path: 'general', label: 'General', icon: SlidersHorizontal },
  { path: 'games', label: 'Games', icon: Gamepad2 },
  { path: 'video', label: 'Video', icon: Video },
  { path: 'audio', label: 'Audio', icon: Volume2 },
  { path: 'account', label: 'Account', icon: UserRound },
  { path: 'cloud', label: 'Cloud', icon: Cloud },
];

/** Settings: a page per area, picked from the sidebar and rendered in the outlet. */
export function SettingsScreen() {
  return (
    <div className="flex min-h-screen">
      <nav
        aria-label="Settings pages"
        className="bg-card flex w-52 shrink-0 flex-col gap-1 border-r p-3"
      >
        <div className="mb-3 flex items-center gap-1">
          <Button
            asChild
            variant="ghost"
            size="icon-sm"
            aria-label="Back"
            title="Back"
          >
            <Link to="/">
              <ArrowLeft aria-hidden />
            </Link>
          </Button>
          <h1 className="text-base font-semibold">Settings</h1>
        </div>
        {pages.map(({ path, label, icon: Icon }) => (
          <NavLink
            key={path}
            to={path}
            className={({ isActive }) =>
              cn(
                'focus-visible:ring-ring flex h-9 items-center gap-2 rounded-md px-3 text-sm focus-visible:ring-2 focus-visible:outline-none',
                isActive
                  ? 'bg-accent text-accent-foreground font-medium'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )
            }
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>

      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-2xl flex-col gap-8 p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
