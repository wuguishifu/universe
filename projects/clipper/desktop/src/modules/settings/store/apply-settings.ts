import { createListenerMiddleware } from '@reduxjs/toolkit';

import type { AppDispatch, RootState } from '../../store';
import { commands } from '../../tauri/lib/commands';

import { selectSettings } from './settings-slice';

/**
 * Sends the settings to the recorder when they change, including when they're first loaded. Not
 * before: until then they're the defaults, which would set the recorder back to them and start
 * its buffer over (twice, once it gets the real ones).
 */
export const applySettingsListener = createListenerMiddleware();
applySettingsListener.startListening.withTypes<RootState, AppDispatch>()({
  predicate: (_action, current, previous) =>
    current.settings._persist.rehydrated &&
    current.settings !== previous.settings,
  effect: (_action, api) => {
    // Without redux-persist's `_persist`, which isn't a setting.
    const { audio, video, uploads, general, games, library, updates, notice } =
      selectSettings(api.getState());
    void commands.applySettings({
      audio,
      video,
      uploads,
      general,
      games,
      library,
      updates,
      notice,
    });
  },
});
