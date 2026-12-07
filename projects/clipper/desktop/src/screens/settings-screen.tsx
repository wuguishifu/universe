import { cn } from 'cn';
import {
  ArrowLeft,
  type LucideIcon,
  SlidersHorizontal,
  UserRound,
  Video,
  Volume2,
} from 'lucide-react';
import { useState } from 'react';

import { Button } from '@libs/web-ui';

import type { CaptureStatus } from '../lib/commands';

import { AccountSettings } from './settings/account-settings';
import { AudioSettings } from './settings/audio-settings';
import { GeneralSettings } from './settings/general-settings';
import { VideoSettings } from './settings/video-settings';

type Page = 'general' | 'video' | 'audio' | 'account';

const pages: { id: Page; label: string; icon: LucideIcon }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'video', label: 'Video', icon: Video },
  { id: 'audio', label: 'Audio', icon: Volume2 },
  { id: 'account', label: 'Account', icon: UserRound },
];

/** Settings: a page per area, picked from the sidebar. */
export function SettingsScreen({
  status,
  onBack,
}: {
  status: CaptureStatus | undefined;
  onBack: () => void;
}) {
  const [page, setPage] = useState<Page>('general');

  return (
    <div className="flex min-h-screen">
      <nav
        aria-label="Settings pages"
        className="bg-card flex w-52 shrink-0 flex-col gap-1 border-r p-3"
      >
        <div className="mb-3 flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back"
            title="Back"
            onClick={onBack}
          >
            <ArrowLeft aria-hidden />
          </Button>
          <h1 className="text-base font-semibold">Settings</h1>
        </div>
        {pages.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={page === id ? 'page' : undefined}
            className={cn(
              'focus-visible:ring-ring flex h-9 items-center gap-2 rounded-md px-3 text-sm focus-visible:ring-2 focus-visible:outline-none',
              page === id
                ? 'bg-accent text-accent-foreground font-medium'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
            onClick={() => setPage(id)}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </button>
        ))}
      </nav>

      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-2xl flex-col gap-8 p-8">
          {page === 'general' && <GeneralSettings />}
          {page === 'video' && <VideoSettings />}
          {page === 'audio' && <AudioSettings status={status} />}
          {page === 'account' && <AccountSettings />}
        </div>
      </main>
    </div>
  );
}
