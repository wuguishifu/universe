import {
  Gamepad2,
  Hourglass,
  Monitor,
  Pin,
  PinOff,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';

import {
  Button,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@libs/web-ui';

import { useSettingsLink } from '../../settings/hooks/use-settings-dialog';
import {
  type CaptureMode,
  type CaptureSource,
  commands,
  type WindowInfo,
} from '../../tauri/lib/commands';

const DESKTOP = 'desktop';

function label(window: WindowInfo) {
  return window.exe ? `${window.title} (${window.exe})` : window.title;
}

/**
 * What's recorded and why (a game, the desktop, something pinned, or nothing yet), and a picker
 * to pin something else by hand.
 */
export function SourcePicker({
  source,
  mode,
}: {
  source: CaptureSource | null;
  mode: CaptureMode | null;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-sm">
        <ModeNote source={source} mode={mode} />
      </div>
      <PinPicker />
    </div>
  );
}

function ModeNote({
  source,
  mode,
}: {
  source: CaptureSource | null;
  mode: CaptureMode | null;
}) {
  const gamesSettings = useSettingsLink('games');
  switch (mode?.kind) {
    case undefined:
      return (
        <>
          <Search
            className="text-muted-foreground size-4 shrink-0"
            aria-hidden
          />
          <span className="text-muted-foreground">Looking for games…</span>
        </>
      );
    case 'game':
      return (
        <>
          <Gamepad2 className="text-good size-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            <span className="font-medium">{mode.name}</span>
            <span className="text-muted-foreground"> · game running</span>
          </span>
        </>
      );
    case 'desktop':
      return (
        <>
          <Monitor className="text-good size-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            <span className="font-medium">Desktop</span>
            <span className="text-muted-foreground"> · no game running</span>
          </span>
        </>
      );
    case 'pinned':
      return (
        <>
          <Pin className="text-warning size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">
              {source?.kind === 'window' ? source.title : 'Desktop'}
            </span>
            <span className="text-muted-foreground">
              {' '}
              · pinned until Clipper restarts
            </span>
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void commands.setPin(null)}
          >
            <PinOff aria-hidden />
            Unpin
          </Button>
        </>
      );
    case 'waiting':
      return (
        <>
          <Hourglass
            className="text-muted-foreground size-4 shrink-0"
            aria-hidden
          />
          <span className="text-muted-foreground min-w-0 truncate">
            Waiting for a game ·{' '}
            <Link {...gamesSettings} className="underline">
              Settings → Games
            </Link>
          </span>
        </>
      );
  }
}

/** Pins the desktop or a window: recorded whatever games are running, until Clipper restarts. */
function PinPicker() {
  const [windows, setWindows] = useState<WindowInfo[]>([]);

  const refresh = useCallback(() => {
    commands.listWindows().then(setWindows, () => setWindows([]));
  }, []);
  useEffect(refresh, [refresh]);

  const choose = (value: string) => {
    if (value === DESKTOP) {
      void commands.setPin({ kind: 'desktop' });
      return;
    }
    const window = windows.find((w) => `window:${w.hwnd}` === value);
    if (window) void commands.setPin({ ...window, kind: 'window' });
  };

  return (
    <div className="flex items-center gap-2">
      {/* An action, not a choice: it's always empty. */}
      <Select value="" onValueChange={choose}>
        <SelectTrigger className="w-full" onFocus={refresh} size="default">
          <SelectValue placeholder="Pin something to record until restart…" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={DESKTOP}>Desktop (primary monitor)</SelectItem>
          </SelectGroup>
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>Windows</SelectLabel>
            {windows.map((w) => (
              <SelectItem key={w.hwnd} value={`window:${w.hwnd}`}>
                {label(w)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Button
        variant="outline"
        size="icon"
        aria-label="Refresh windows"
        onClick={refresh}
      >
        <RefreshCw aria-hidden />
      </Button>
    </div>
  );
}
