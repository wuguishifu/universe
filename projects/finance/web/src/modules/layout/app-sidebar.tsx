'use client';

import { useQuery } from 'convex/react';
import {
  LandmarkIcon,
  LayoutDashboardIcon,
  ReceiptTextIcon,
  SettingsIcon,
  WalletIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import {
  Avatar,
  AvatarFallback,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

/** The main navigation. Add pages here as they're built. */
const NAV_ITEMS = [
  { href: '/', label: 'Overview', icon: LayoutDashboardIcon },
  { href: '/accounts', label: 'Accounts', icon: LandmarkIcon },
  { href: '/transactions', label: 'Transactions', icon: ReceiptTextIcon },
];

export function AppSidebar() {
  const pathname = usePathname();
  const viewer = useQuery(api.users.viewer);
  const email = viewer?.email ?? '';

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <WalletIcon className="size-4" />
                </div>
                <span className="font-semibold">Finance</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV_ITEMS.map(({ href, label, icon: Icon }) => (
                <SidebarMenuItem key={href}>
                  <SidebarMenuButton
                    asChild
                    isActive={pathname === href}
                    tooltip={label}
                  >
                    <Link href={href}>
                      <Icon />
                      <span>{label}</span>
                    </Link>
                  </SidebarMenuButton>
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
              size="lg"
              asChild
              isActive={pathname.startsWith('/settings')}
              tooltip="Settings"
            >
              <Link href="/settings">
                <Avatar>
                  <AvatarFallback className="bg-sidebar-accent font-medium text-sidebar-accent-foreground uppercase">
                    {email.charAt(0) || '?'}
                  </AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate text-sm font-medium">
                    {email || '…'}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    Settings
                  </span>
                </div>
                <SettingsIcon className="ml-auto" />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
