import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import {
  Button,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@libs/web-ui';

import { commands, type WindowInfo } from '../lib/commands';

function label(window: WindowInfo) {
  return window.exe ? `${window.title} (${window.exe})` : window.title;
}

/** Picks the window that's recorded. Nothing is, until one's picked. */
export function SourcePicker({ source }: { source: WindowInfo | null }) {
  const [windows, setWindows] = useState<WindowInfo[]>([]);

  const refresh = useCallback(() => {
    commands.listWindows().then(setWindows, () => setWindows([]));
  }, []);
  useEffect(refresh, [refresh]);

  // Keep the recorded window listed even after it's gone from the list (closed, or cloaked).
  const options =
    source && !windows.some((w) => w.hwnd === source.hwnd)
      ? [source, ...windows]
      : windows;

  const choose = (value: string) => {
    const window = options.find((w) => String(w.hwnd) === value);
    if (window) void commands.setSource(window);
  };

  return (
    <div className="flex items-center gap-2">
      {/* Controlled, so it empties when the recorded window closes. */}
      <Select
        value={source ? String(source.hwnd) : ''}
        onValueChange={choose}
      >
        <SelectTrigger className="w-full" onFocus={refresh} size="default">
          <SelectValue placeholder="Pick a window to record" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((w) => (
              <SelectItem key={w.hwnd} value={String(w.hwnd)}>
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
