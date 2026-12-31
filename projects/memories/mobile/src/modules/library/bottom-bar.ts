import { useEffect, useSyncExternalStore } from 'react';

// The tab bar and the upload tray are outside the screens, so one that puts a bar of its own at the
// bottom says so here. Each tab can have one up.
let hiding = 0;
const listeners = new Set<() => void>();

function addHiding(change: 1 | -1) {
  hiding += change;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Keeps the tab bar and the upload tray out of the way of a screen's own bottom bar while `hide` is true. */
export function useHideBottomBar(hide: boolean) {
  useEffect(() => {
    if (!hide) return;
    addHiding(1);
    return () => addHiding(-1);
  }, [hide]);
}

/** Whether a screen has them out of the way. */
export function useBottomBarHidden(): boolean {
  return useSyncExternalStore(subscribe, () => hiding > 0);
}
