import { combineReducers, configureStore } from '@reduxjs/toolkit';
import { useDispatch, useSelector } from 'react-redux';
import {
  FLUSH,
  PAUSE,
  PERSIST,
  type PersistConfig,
  persistReducer,
  persistStore,
  PURGE,
  REGISTER,
  REHYDRATE,
} from 'redux-persist';
// The ES module build: `lib/` is CommonJS, whose default import is the module object, not the
// function, so the rehydrate threw and settings only loaded (as their defaults) on the timeout.
import autoMergeLevel2 from 'redux-persist/es/stateReconciler/autoMergeLevel2';

import { captureSlice } from '../capture/store/capture-slice';
import { applySettingsListener } from '../settings/store/apply-settings';
import {
  settingsSlice,
  type SettingsState,
} from '../settings/store/settings-slice';

import { tauriStorage } from './tauri-storage';

// `deserialize` isn't in redux-persist's types, but it's read: false keeps what's stored as it is,
// to match `serialize: false`. (This is a variable rather than an inline object so the extra
// field type-checks.) Typed, so the reconciler below is checked against the settings.
const persistConfig: PersistConfig<SettingsState> & { deserialize: false } = {
  key: 'settings',
  version: 1,
  storage: tauriStorage,
  serialize: false,
  deserialize: false,
  // Merges each group of settings into its defaults, so a setting added to a group later (missing
  // from what's stored) takes its default rather than being undefined.
  stateReconciler: autoMergeLevel2,
};

// Only the settings are persisted: the capture status is only true of the recorder as it is now.
const reducer = combineReducers({
  settings: persistReducer(persistConfig, settingsSlice.reducer),
  capture: captureSlice.reducer,
});

export const store = configureStore({
  reducer,
  middleware: (getDefault) =>
    getDefault({
      // redux-persist's own actions carry functions.
      serializableCheck: {
        ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
      },
    }).prepend(applySettingsListener.middleware),
});

export const persistor = persistStore(store);

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
