import {
  Film,
  FileVideo,
  FlaskConical,
  House,
  type LucideIcon,
  Settings,
} from 'lucide-react';
import { useState } from 'react';
import { NavLink, useMatch } from 'react-router';

import {
  Badge,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  TooltipProvider,
} from '@libs/web-ui';

import { useSettingsDialog } from './modules/settings/hooks/use-settings-dialog';
import { useUpdateAvailable } from './modules/updates/hooks/use-update-status';

type Page = { to: string; label: string; icon: LucideIcon; end?: boolean };

const screens: Page[] = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/library', label: 'Clips', icon: Film },
  { to: '/originals', label: 'Original Files', icon: FileVideo },
  // Only in development, like its route (see router.tsx).
  ...(import.meta.env.DEV
    ? [{ to: '/dev', label: 'Dev', icon: FlaskConical }]
    : []),
];

// Whether the sidebar's expanded, kept between launches. Local storage rather than the settings
// store: those are sent to the recorder and mirrored in Rust, and this is only the UI's.
const OPEN_KEY = 'sidebar-open';

/**
 * The sidebar beside the screens, which collapses to its icons (from its button, its edge or
 * Ctrl+B). The window's at least 768px wide (see tauri.conf.json): any narrower and shadcn's
 * sidebar turns into a sheet with nothing to open it.
 */
export function SidebarLayout({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(
    () => localStorage.getItem(OPEN_KEY) !== 'false',
  );
  return (
    <TooltipProvider>
      <SidebarProvider
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          localStorage.setItem(OPEN_KEY, String(value));
        }}
        className="h-svh"
      >
        <AppSidebar />
        {/* Relative so it's the containing block of absolutely placed elements inside, like the
            pagination's sr-only label: otherwise they're placed against the page, past the
            bottom of the window, and the page scrolls too. */}
        <div className="relative min-w-0 flex-1 overflow-y-auto">
          {children}
        </div>
      </SidebarProvider>
    </TooltipProvider>
  );
}

/** A link per screen, and a button opening settings over them. */
function AppSidebar() {
  const settings = useSettingsDialog();
  const updateAvailable = useUpdateAvailable();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-8 items-center justify-between gap-2">
          <span className="truncate pl-2 text-base font-semibold group-data-[collapsible=icon]:hidden">
            Clipper
          </span>
          {/* The menu buttons' size, so its icon lines up with theirs when collapsed. */}
          <SidebarTrigger
            title="Collapse or expand the sidebar (Ctrl+B)"
            className="size-8 cursor-pointer"
          />
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {screens.map((page) => (
                <SidebarMenuItem key={page.to}>
                  <PageButton {...page} />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              className="cursor-pointer"
              isActive={settings.page !== null}
              tooltip={
                updateAvailable
                  ? 'Settings: an update is available'
                  : 'Settings'
              }
              onClick={() => settings.open()}
            >
              <Settings />
              <span>Settings</span>
            </SidebarMenuButton>
            {updateAvailable && (
              <>
                <SidebarMenuBadge>
                  <Badge>Update</Badge>
                </SidebarMenuBadge>
                {/* The badge is hidden with the sidebar collapsed to its icons: a dot instead. */}
                <span
                  aria-hidden
                  className="bg-primary pointer-events-none absolute top-1 right-1 hidden size-2 rounded-full group-data-[collapsible=icon]:block"
                />
              </>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function PageButton({ to, label, icon: Icon, end }: Page) {
  const active = useMatch({ path: to, end: end ?? false }) !== null;
  return (
    <SidebarMenuButton asChild isActive={active} tooltip={label}>
      <NavLink to={to} end={end}>
        <Icon />
        <span>{label}</span>
      </NavLink>
    </SidebarMenuButton>
  );
}
