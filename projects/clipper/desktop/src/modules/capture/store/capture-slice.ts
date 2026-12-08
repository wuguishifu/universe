import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import type { RootState } from '../../store';
import type { CaptureStatus } from '../../tauri/lib/commands';

/**
 * What the recorder last reported, polled by the app layout (src/app.tsx). Not persisted: it's only
 * true of the recorder as it is now.
 */
export type CaptureState = {
  /** Unset until the first poll answers. */
  status: CaptureStatus | undefined;
  /** Why the last poll failed, until one succeeds. */
  error: string | undefined;
  /** Why the last save failed, until one succeeds. */
  saveError: string | undefined;
};

const initialState: CaptureState = {
  status: undefined,
  error: undefined,
  saveError: undefined,
};

export const captureSlice = createSlice({
  name: 'capture',
  initialState,
  reducers: {
    statusReceived(state, action: PayloadAction<CaptureStatus>) {
      state.status = action.payload;
      state.error = undefined;
    },
    statusFailed(state, action: PayloadAction<string>) {
      state.error = action.payload;
    },
    /** A save finished: with why it failed, or null if it worked. */
    saveFinished(state, action: PayloadAction<string | null>) {
      state.saveError = action.payload ?? undefined;
    },
  },
});

export const { statusReceived, statusFailed, saveFinished } =
  captureSlice.actions;

export function selectCapture(state: RootState): CaptureState {
  return state.capture;
}
