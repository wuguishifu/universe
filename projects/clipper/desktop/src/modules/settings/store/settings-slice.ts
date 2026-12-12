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
    /**
     * Uploads each clip to clipper-service as it's saved. Off (the default), clips stay on this PC
     * unless one's uploaded by hand. Either way an uploaded clip's file is deleted from this PC
     * once it's sent: the service keeps the original.
     */
    enabled: boolean;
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
  library: {
    /**
     * The library folder, with `originals` (saved clips) and `cuts` in it; null for
     * `Videos\Clipper`. Changing it only changes where new files go.
     */
    folder: string | null;
  };
  updates: {
    /**
     * Downloads a new version as soon as it's found (see src-tauri/src/updater.rs). Installing it
     * still waits to be asked, or for the next launch.
     */
    autoDownload: boolean;
    /** Updates to every change's release (prereleases), not only the stable ones. */
    prereleases: boolean;
  };
  notice: {
    /**
     * Shows a notice over a game (its name, and the save shortcut) once it's started recording
     * (see src-tauri/src/notice.rs).
     */
    enabled: boolean;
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
  uploads: { enabled: false },
  general: { keepWindowLoaded: false },
  games: { list: [], recordDesktop: true },
  library: { folder: null },
  updates: { autoDownload: true, prereleases: false },
  notice: { enabled: true },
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
    setUploadsEnabled(state, action: PayloadAction<boolean>) {
      state.uploads.enabled = action.payload;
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
    /** Null for the default, `Videos\Clipper`. */
    setLibraryFolder(state, action: PayloadAction<string | null>) {
      state.library.folder = action.payload;
    },
    setAutoDownloadUpdates(state, action: PayloadAction<boolean>) {
      state.updates.autoDownload = action.payload;
    },
    setPrereleaseUpdates(state, action: PayloadAction<boolean>) {
      state.updates.prereleases = action.payload;
    },
    setNoticeEnabled(state, action: PayloadAction<boolean>) {
      state.notice.enabled = action.payload;
    },
  },
});

export const {
  setAudioTrack,
  setMicrophoneDevice,
  setMaxHeight,
  setUploadsEnabled,
  setKeepWindowLoaded,
  addGame,
  removeGame,
  renameGame,
  setRecordDesktop,
  setLibraryFolder,
  setAutoDownloadUpdates,
  setPrereleaseUpdates,
  setNoticeEnabled,
} = settingsSlice.actions;

export function selectSettings(state: RootState): SettingsState {
  return state.settings;
}
