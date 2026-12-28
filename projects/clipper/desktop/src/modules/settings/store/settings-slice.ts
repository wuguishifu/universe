import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import type { RootState } from '../../store';
import { clampClipSeconds, MAX_CLIP_SECONDS } from '../lib/clip-duration';

/** Whether, and how, the microphone's background noise is taken out: see `voiceIsolation`. */
export type VoiceIsolation = 'off' | 'auto' | 'fixed';

/**
 * Whether Clipper starts when the user signs in to Windows, and if so whether it opens its window
 * or stays in the tray. Mirrors `Startup` in src-tauri/src/settings.rs.
 */
export type Startup = 'off' | 'open' | 'minimized';

/** Light or dark, or whichever Windows is set to. Mirrors `Theme` in src-tauri/src/settings.rs. */
export type Theme = 'system' | 'light' | 'dark';

/**
 * The fixed strengths offered, strongest first: the most noise is turned down by, in dB.
 * Mirrors `STRENGTHS_DB` in crates/capture/src/voice.rs.
 */
export const VOICE_ISOLATION_STRENGTHS = [
  { db: 30, label: 'Strong' },
  { db: 18, label: 'Medium' },
  { db: 12, label: 'Light' },
  { db: 6, label: 'Gentle' },
] as const;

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
    /**
     * Makes the sources in a clip's mixed track about as loud as each other (by EBU R128
     * loudness) before they're mixed. The separate tracks are never changed. Applies to the next
     * clip saved, without starting the buffer over.
     */
    normalizeVolume: boolean;
    /**
     * Whether, and how hard, the microphone's background noise (hiss, fans, keyboard) is taken
     * out of a clip's mixed track before it's mixed: 'auto' cleans a noisier microphone harder,
     * 'fixed' at `voiceIsolationDb`. The microphone's own track is never changed. Applies to the
     * next clip saved, without starting the buffer over.
     */
    voiceIsolation: VoiceIsolation;
    /** With `voiceIsolation` 'fixed', the most the noise is turned down by, in dB. */
    voiceIsolationDb: number;
  };
  video: {
    /**
     * The tallest clips are recorded at (720 for 720p): a larger window is scaled down to it,
     * keeping its shape. Null records at the window's own size.
     */
    maxHeight: number | null;
    /**
     * How far back a saved clip goes, in seconds (see lib/clip-duration.ts for the range).
     * Changing it doesn't start the buffer over: a shorter one drops what's older right away, a
     * longer one fills as it records.
     */
    clipSeconds: number;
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
    /** Launch at startup: see `Startup` (and src-tauri/src/startup.rs). */
    startup: Startup;
    /** Rust applies it to the window, and the UI follows (see main.tsx). */
    theme: Theme;
    /**
     * The shortcut that saves a clip, as lib/shortcut.ts writes it (`Alt+F9`), or null for the
     * default. Set it through `commands.setSaveShortcut` first, which says if it can't be used.
     */
    saveShortcut: string | null;
  };
  games: {
    /**
     * The user's own choices: games to record whenever they're running, and programs never to
     * record (see src-tauri/src/games.rs). They come before what Clipper knows.
     */
    list: Game[];
    /** Records the games Clipper knows (src-tauri/src/game_list.rs), as well as the user's. */
    detect: boolean;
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
    /** The corner of the game's monitor it shows in. */
    corner: NoticeCorner;
  };
};

export type NoticeCorner =
  'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

/** Whether to record a program whenever it's running, or never to. */
export type GameMode = 'record' | 'ignore';

/** A program the user has chosen to record, or never to, whenever it's running. */
export type Game = {
  /** Its executable's file name, e.g. `VALORANT-Win64-Shipping.exe`, matched case aside. */
  exe: string;
  /** What to call it. */
  name: string;
  /** Missing for games added before there was a choice, which are all recorded. */
  mode?: GameMode;
};

export function gameMode(game: Game): GameMode {
  return game.mode ?? 'record';
}

export function sameExe(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}

const initialState: SettingsState = {
  audio: {
    game: true,
    discord: true,
    microphone: false,
    microphoneDevice: null,
    microphoneDeviceName: null,
    normalizeVolume: false,
    voiceIsolation: 'auto',
    voiceIsolationDb: 6,
  },
  video: { maxHeight: null, clipSeconds: MAX_CLIP_SECONDS },
  uploads: { enabled: false },
  general: {
    keepWindowLoaded: false,
    startup: 'off',
    theme: 'system',
    saveShortcut: null,
  },
  games: { list: [], detect: true, recordDesktop: true },
  library: { folder: null },
  updates: { autoDownload: true, prereleases: false },
  notice: { enabled: true, corner: 'topRight' },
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
    setNormalizeVolume(state, action: PayloadAction<boolean>) {
      state.audio.normalizeVolume = action.payload;
    },
    /** Off, automatic, or fixed at a strength in dB. */
    setVoiceIsolation(
      state,
      action: PayloadAction<'off' | 'auto' | { db: number }>,
    ) {
      const choice = action.payload;
      if (typeof choice === 'string') {
        state.audio.voiceIsolation = choice;
      } else {
        state.audio.voiceIsolation = 'fixed';
        state.audio.voiceIsolationDb = choice.db;
      }
    },
    /** Null for the window's own size. */
    setMaxHeight(state, action: PayloadAction<number | null>) {
      state.video.maxHeight = action.payload;
    },
    /** Kept in range, in whole seconds. (The slider snaps a drag to its ticks itself.) */
    setClipSeconds(state, action: PayloadAction<number>) {
      state.video.clipSeconds = clampClipSeconds(action.payload);
    },
    setUploadsEnabled(state, action: PayloadAction<boolean>) {
      state.uploads.enabled = action.payload;
    },
    setKeepWindowLoaded(state, action: PayloadAction<boolean>) {
      state.general.keepWindowLoaded = action.payload;
    },
    setStartup(state, action: PayloadAction<Startup>) {
      state.general.startup = action.payload;
    },
    setTheme(state, action: PayloadAction<Theme>) {
      state.general.theme = action.payload;
    },
    /** Null for the default. */
    setSaveShortcut(state, action: PayloadAction<string | null>) {
      state.general.saveShortcut = action.payload;
    },
    /**
     * Records a program whenever it's running, or never records it (`mode`), replacing any choice
     * already made for its executable.
     */
    addGame(state, action: PayloadAction<Game>) {
      const game = { ...action.payload, mode: gameMode(action.payload) };
      const index = state.games.list.findIndex((g) => sameExe(g.exe, game.exe));
      if (index === -1) {
        state.games.list.push(game);
      } else {
        state.games.list[index] = game;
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
    setDetectGames(state, action: PayloadAction<boolean>) {
      state.games.detect = action.payload;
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
    setNoticeCorner(state, action: PayloadAction<NoticeCorner>) {
      state.notice.corner = action.payload;
    },
  },
});

export const {
  setAudioTrack,
  setMicrophoneDevice,
  setNormalizeVolume,
  setVoiceIsolation,
  setMaxHeight,
  setClipSeconds,
  setUploadsEnabled,
  setKeepWindowLoaded,
  setStartup,
  setTheme,
  setSaveShortcut,
  addGame,
  removeGame,
  renameGame,
  setDetectGames,
  setRecordDesktop,
  setLibraryFolder,
  setAutoDownloadUpdates,
  setPrereleaseUpdates,
  setNoticeEnabled,
  setNoticeCorner,
} = settingsSlice.actions;

export function selectSettings(state: RootState): SettingsState {
  return state.settings;
}
