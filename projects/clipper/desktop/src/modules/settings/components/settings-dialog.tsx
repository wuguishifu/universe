import { cn } from 'cn';
import {
  CircleArrowUp,
  Cloud,
  Gamepad2,
  type LucideIcon,
  SlidersHorizontal,
  UserRound,
  Video,
  Volume2,
} from 'lucide-react';
import { type ComponentType, useRef } from 'react';

import { Badge, Dialog, DialogContent, DialogTitle } from '@libs/web-ui';

import { useUpdateAvailable } from '../../updates/hooks/use-update-status';
import {
  type SettingsPage,
  useSettingsDialog,
} from '../hooks/use-settings-dialog';

import { AccountSettings } from './account-settings';
import { AudioSettings } from './audio-settings';
import { CloudSettings } from './cloud-settings';
import { GamesSettings } from './games-settings';
import { GeneralSettings } from './general-settings';
import { UpdateSettings } from './update-settings';
import { VideoSettings } from './video-settings';

type PageInfo = {
  page: SettingsPage;
  label: string;
  icon: LucideIcon;
  component: ComponentType;
};

// A tuple, so the first page is known to be there.
const pages = [
  {
    page: 'general',
    label: 'General',
    icon: SlidersHorizontal,
    component: GeneralSettings,
  },
  { page: 'games', label: 'Games', icon: Gamepad2, component: GamesSettings },
  { page: 'video', label: 'Video', icon: Video, component: VideoSettings },
  { page: 'audio', label: 'Audio', icon: Volume2, component: AudioSettings },
  {
    page: 'account',
    label: 'Account',
    icon: UserRound,
    component: AccountSettings,
  },
  { page: 'cloud', label: 'Cloud', icon: Cloud, component: CloudSettings },
  {
    page: 'update',
    label: 'Update',
    icon: CircleArrowUp,
    component: UpdateSettings,
  },
] as const satisfies readonly PageInfo[];

/**
 * Settings, in a modal over whatever screen is open: a page per area, picked from its own list.
 * Opened by `?settings=<page>` (see use-settings-dialog.ts).
 */
export function SettingsDialog() {
  const { page, show, close } = useSettingsDialog();
  const updateAvailable = useUpdateAvailable();
  // The page shown last, so closing fades it out rather than switching to the first.
  const shown = useRef<SettingsPage>('general');
  if (page) shown.current = page;
  const current: PageInfo =
    pages.find((p) => p.page === shown.current) ?? pages[0];
  const Page = current.component;
  return (
    <Dialog open={page !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[calc(100svh-4rem)] w-[calc(100vw-4rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
      >
        <header className="flex h-12 shrink-0 items-center border-b px-4">
          <DialogTitle>Settings</DialogTitle>
        </header>
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label="Settings pages"
            className="flex w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r p-3"
          >
            {pages.map(({ page: p, label, icon: Icon }) => (
              <button
                key={p}
                type="button"
                aria-current={p === current.page ? 'page' : undefined}
                onClick={() => show(p)}
                className={cn(
                  'focus-visible:ring-ring flex h-9 shrink-0 items-center gap-2 rounded-md px-3 text-left text-sm focus-visible:ring-2 focus-visible:outline-none',
                  p === current.page
                    ? 'bg-accent text-accent-foreground font-medium'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
                {p === 'update' && updateAvailable && (
                  <Badge className="ml-auto">New</Badge>
                )}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex max-w-2xl flex-col gap-8 p-8">
              <Page />
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
