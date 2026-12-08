import { focusManager } from '@tanstack/react-query';
import { getCurrentWindow } from '@tauri-apps/api/window';

import { createClipperQueryClient } from '@projects/clipper-ui';

// The webview doesn't always see the window gain focus (coming back from the tray, say), so
// react-query hears it from Tauri: focusing the window refetches what's stale.
focusManager.setEventListener((handleFocus) => {
  const unlisten = getCurrentWindow().onFocusChanged(({ payload }) =>
    handleFocus(payload),
  );
  return () => void unlisten.then((stop) => stop());
});

export const queryClient = createClipperQueryClient();
