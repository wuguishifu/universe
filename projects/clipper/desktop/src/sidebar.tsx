import { cn } from 'cn';
import {
  Cloud,
  Film,
  FileVideo,
  Gamepad2,
  House,
  type LucideIcon,
  Settings,
  SlidersHorizontal,
  UserRound,
  Video,
  Volume2,
} from 'lucide-react';
import { NavLink, useMatch } from 'react-router';

type Page = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Its pages are listed under it, and the open one is highlighted instead of it. */
  parent?: boolean;
};

const screens: Page[] = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/library', label: 'Clips', icon: Film },
  { to: '/originals', label: 'Original Files', icon: FileVideo },
];

const settingsPages: Page[] = [
  { to: '/settings/general', label: 'General', icon: SlidersHorizontal },
  { to: '/settings/games', label: 'Games', icon: Gamepad2 },
  { to: '/settings/video', label: 'Video', icon: Video },
  { to: '/settings/audio', label: 'Audio', icon: Volume2 },
  { to: '/settings/account', label: 'Account', icon: UserRound },
  { to: '/settings/cloud', label: 'Cloud', icon: Cloud },
];

/** The app's navigation: a link per screen, with settings' pages under it while it's open. */
export function Sidebar() {
  const inSettings = useMatch('/settings/*') !== null;
  return (
    <nav
      aria-label="Clipper"
      className="bg-card flex w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r p-3"
    >
      <h1 className="mb-3 px-3 text-base font-semibold">Clipper</h1>
      {screens.map((page) => (
        <SidebarLink key={page.to} {...page} />
      ))}
      <div className="mt-auto flex flex-col pt-3">
        <SidebarLink to="/settings" label="Settings" icon={Settings} parent />
        {/* Always rendered so it can slide open: rows from 0fr to 1fr animate to its height. */}
        <div
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
            inSettings
              ? 'grid-rows-[1fr] opacity-100'
              : 'grid-rows-[0fr] opacity-0',
          )}
        >
          <div
            role="group"
            aria-label="Settings pages"
            inert={!inSettings}
            className="min-h-0 overflow-hidden"
          >
            <div className="mt-1 ml-4 flex flex-col gap-1 border-l pb-0.5 pl-2">
              {settingsPages.map((page) => (
                <SidebarLink key={page.to} {...page} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </nav>
  );
}

function SidebarLink({ to, label, icon: Icon, end, parent }: Page) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'focus-visible:ring-ring flex h-9 shrink-0 items-center gap-2 rounded-md px-3 text-sm focus-visible:ring-2 focus-visible:outline-none',
          isActive && parent
            ? 'text-foreground font-medium hover:bg-accent/60'
            : isActive
              ? 'bg-accent text-accent-foreground font-medium'
              : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
        )
      }
    >
      <Icon className="size-4" aria-hidden />
      {label}
    </NavLink>
  );
}
