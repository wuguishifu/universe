import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import type { RootState } from '../../store';

/**
 * The user's settings. Persisted (see modules/store), and sent to the recorder whenever they
 * change (see apply-settings.ts). Mirrored by `Settings` in src-tauri/src/settings.rs, which reads the persisted copy at
 * launch: keep the defaults the same in both.
 */
export type SettingsState = {
  audio: {
    /** A track of the app being recorded. */
    game: boolean;
    /** A track of Discord, which waits for Discord to start if it isn't running. */
    discord: boolean;
    microphone: boolean;
    /** The chosen input device's ID, or null for Windows' default. */
    microphoneDevice: string | null;
    /** Its name, to show while it's unplugged (and so isn't listed). */
    microphoneDeviceName: string | null;
  };
  video: {
    /**
     * The tallest clips are recorded at (720 for 720p): a larger window is scaled down to it,
     * keeping its shape. Null records at the window's own size.
     */
    maxHeight: number | null;
  };
  uploads: {
    /** Queues each clip to upload to clipper-service as it's saved. Off, clips upload when asked. */
    automatic: boolean;
    /**
     * Deletes each clip's file from this PC once it's uploaded and sent to be processed, to save
     * space. The service keeps the original.
     */
    deleteAfterUpload: boolean;
  };
  general: {
    /**
     * Closing the window only hides it, so it opens again as it was. Off, closing it frees the
     * webview's memory, and the UI loads again when it's opened.
     */
    keepWindowLoaded: boolean;
  };
  games: {
    /** Recorded whenever one's running (see src-tauri/src/games.rs). */
    list: Game[];
    /** With no game running, records the desktop (the primary monitor); off, records nothing. */
    recordDesktop: boolean;
  };
};

/** A game to record whenever it's running. */
export type Game = {
  /** Its executable's file name, e.g. `VALORANT-Win64-Shipping.exe`, matched case aside. */
  exe: string;
  /** What to call it. */
  name: string;
};

function sameExe(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}

const initialState: SettingsState = {
  audio: {
    game: true,
    discord: true,
    microphone: false,
    microphoneDevice: null,
    microphoneDeviceName: null,
  },
  video: { maxHeight: null },
  uploads: { automatic: true, deleteAfterUpload: false },
  general: { keepWindowLoaded: false },
  games: { list: [], recordDesktop: true },
};

type AudioTrack = 'game' | 'discord' | 'microphone';

export const settingsSlice = createSlice({
  name: 'settings',
  initialState,
  reducers: {
    setAudioTrack(
      state,
      action: PayloadAction<{ track: AudioTrack; on: boolean }>,
    ) {
      state.audio[action.payload.track] = action.payload.on;
    },
    /** Null for Windows' default. */
    setMicrophoneDevice(
      state,
      action: PayloadAction<{ id: string; name: string } | null>,
    ) {
      state.audio.microphoneDevice = action.payload?.id ?? null;
      state.audio.microphoneDeviceName = action.payload?.name ?? null;
    },
    /** Null for the window's own size. */
    setMaxHeight(state, action: PayloadAction<number | null>) {
      state.video.maxHeight = action.payload;
    },
    setUploadAutomatically(state, action: PayloadAction<boolean>) {
      state.uploads.automatic = action.payload;
    },
    setDeleteAfterUpload(state, action: PayloadAction<boolean>) {
      state.uploads.deleteAfterUpload = action.payload;
    },
    setKeepWindowLoaded(state, action: PayloadAction<boolean>) {
      state.general.keepWindowLoaded = action.payload;
    },
    /** Adds a game, unless one with the same executable is already listed. */
    addGame(state, action: PayloadAction<Game>) {
      if (!state.games.list.some((g) => sameExe(g.exe, action.payload.exe))) {
        state.games.list.push(action.payload);
      }
    },
    removeGame(state, action: PayloadAction<string>) {
      state.games.list = state.games.list.filter(
        (g) => !sameExe(g.exe, action.payload),
      );
    },
    renameGame(state, action: PayloadAction<Game>) {
      const game = state.games.list.find((g) =>
        sameExe(g.exe, action.payload.exe),
      );
      if (game) game.name = action.payload.name;
    },
    setRecordDesktop(state, action: PayloadAction<boolean>) {
      state.games.recordDesktop = action.payload;
    },
  },
});

export const {
  setAudioTrack,
  setMicrophoneDevice,
  setMaxHeight,
  setUploadAutomatically,
  setDeleteAfterUpload,
  setKeepWindowLoaded,
  addGame,
  removeGame,
  renameGame,
  setRecordDesktop,
} = settingsSlice.actions;

export function selectSettings(state: RootState): SettingsState {
  return state.settings;
}
