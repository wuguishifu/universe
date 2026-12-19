import { useMemo, useRef } from 'react';

/**
 * How many items a dialog has changed since it opened, batch by batch, to tell `onDone` once it
 * closes. It calls the `onDone` from when it opened: that one counts from the total before any
 * changed, which is refetched while the dialog's still open.
 */
export function useChangedCount(onDone: (count: number) => void) {
  const state = useRef({ count: 0, onDone });
  const actions = useMemo(
    () => ({
      /** A batch changed this many more. */
      add: (count: number) => {
        state.current.count += count;
      },
      finish: () => state.current.onDone(state.current.count),
      /** Whether any changed, so closing after a failure still has something to tell. */
      any: () => state.current.count > 0,
    }),
    [],
  );
  return {
    ...actions,
    /** Call as the dialog opens. */
    start: () => {
      state.current = { count: 0, onDone };
    },
  };
}
