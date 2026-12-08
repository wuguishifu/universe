import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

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

import {
  type CaptureSource,
  type WindowInfo,
  commands,
} from '../../tauri/lib/commands';

const DESKTOP = 'desktop';

function label(window: WindowInfo) {
  return window.exe ? `${window.title} (${window.exe})` : window.title;
}

/** The Select's value for a source. */
function valueOf(source: CaptureSource | null) {
  if (!source) return '';
  return source.kind === 'desktop' ? DESKTOP : `window:${source.hwnd}`;
}

/**
 * Picks what's recorded: the desktop (the primary monitor) or one window. Nothing is, until
 * something's picked.
 */
export function SourcePicker({ source }: { source: CaptureSource | null }) {
  const [windows, setWindows] = useState<WindowInfo[]>([]);

  const refresh = useCallback(() => {
    commands.listWindows().then(setWindows, () => setWindows([]));
  }, []);
  useEffect(refresh, [refresh]);

  // Keep the recorded window listed even after it's gone from the list (closed, or cloaked).
  const recorded = source?.kind === 'window' ? source : null;
  const options =
    recorded && !windows.some((w) => w.hwnd === recorded.hwnd)
      ? [recorded, ...windows]
      : windows;

  const choose = (value: string) => {
    if (value === DESKTOP) {
      void commands.setSource({ kind: 'desktop' });
      return;
    }
    const window = options.find((w) => `window:${w.hwnd}` === value);
    if (window) void commands.setSource({ ...window, kind: 'window' });
  };

  return (
    <div className="flex items-center gap-2">
      {/* Controlled, so it empties when the recorded window closes. */}
      <Select value={valueOf(source)} onValueChange={choose}>
        <SelectTrigger className="w-full" onFocus={refresh} size="default">
          <SelectValue placeholder="Pick what to record" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={DESKTOP}>Desktop (primary monitor)</SelectItem>
          </SelectGroup>
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>Windows</SelectLabel>
            {options.map((w) => (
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
