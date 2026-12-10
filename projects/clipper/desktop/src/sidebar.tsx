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
import { useState } from 'react';
import { NavLink, useMatch } from 'react-router';

import {
  Collapsible,
  CollapsibleContent,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  TooltipProvider,
} from '@libs/web-ui';

type Page = { to: string; label: string; icon: LucideIcon; end?: boolean };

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
        <div className="min-w-0 flex-1 overflow-y-auto">{children}</div>
      </SidebarProvider>
    </TooltipProvider>
  );
}

/** A link per screen, with settings' pages under it while it's open. */
function AppSidebar() {
  const inSettings = useMatch('/settings/*') !== null;
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-8 items-center justify-between gap-2">
          <span className="truncate pl-2 text-base font-semibold group-data-[collapsible=icon]:hidden">
            Clipper
          </span>
          <SidebarTrigger title="Collapse or expand the sidebar (Ctrl+B)" />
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
          <Collapsible asChild open={inSettings}>
            <SidebarMenuItem>
              {/* Never highlighted: the open page is, under it or (collapsed) below it. */}
              <SidebarMenuButton
                asChild
                tooltip="Settings"
                className={inSettings ? 'font-medium' : undefined}
              >
                <NavLink to="/settings">
                  <Settings />
                  <span>Settings</span>
                </NavLink>
              </SidebarMenuButton>
              <CollapsibleContent>
                <SidebarMenuSub aria-label="Settings pages">
                  {settingsPages.map(({ to, label, icon: Icon }) => (
                    <SidebarMenuSubItem key={to}>
                      <SubPageLink to={to}>
                        <Icon />
                        <span>{label}</span>
                      </SubPageLink>
                    </SidebarMenuSubItem>
                  ))}
                </SidebarMenuSub>
              </CollapsibleContent>
            </SidebarMenuItem>
          </Collapsible>
          {/* Collapsed, the sub-menu's hidden: settings' pages are icons of their own instead. */}
          {inSettings &&
            settingsPages.map((page) => (
              <SidebarMenuItem
                key={page.to}
                className="hidden group-data-[collapsible=icon]:block"
              >
                <PageButton {...page} />
              </SidebarMenuItem>
            ))}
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

function SubPageLink({
  to,
  children,
}: {
  to: string;
  children: React.ReactNode;
}) {
  const active = useMatch(to) !== null;
  return (
    <SidebarMenuSubButton asChild isActive={active}>
      <NavLink to={to}>{children}</NavLink>
    </SidebarMenuSubButton>
  );
}
