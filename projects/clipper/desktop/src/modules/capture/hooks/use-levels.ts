import { useEffect, useState } from 'react';

import { useWindowVisible } from '../../tauri/hooks/use-window-visible';
import { commands } from '../../tauri/lib/commands';

/** Each track's recent peak (0 to 1), in the order of the status's tracks, ten times a second. */
export function useLevels() {
  const [levels, setLevels] = useState<number[]>([]);
  const visible = useWindowVisible();
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => {
      commands.getLevels().then(setLevels, () => setLevels([]));
    }, 100);
    return () => clearInterval(timer);
  }, [visible]);
  return levels;
}
