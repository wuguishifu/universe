import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import type { SettingsState } from '../../settings/store/settings-slice';

/** Mirrors `WindowInfo` in crates/capture/src/window_list.rs. */
export type WindowInfo = {
  hwnd: number;
  title: string;
  exe: string;
  /** The executable's full path; empty when the process can't be opened. */
  path: string;
  pid: number;
};

/** Mirrors `CaptureSource` in crates/capture/src/source.rs: what the video shows. */
export type CaptureSource =
  | ({ kind: 'window' } & WindowInfo)
  /** Everything on the primary monitor, the mouse cursor included. */
  | { kind: 'desktop' };

/** Mirrors `Mode` in src-tauri/src/games.rs: why what's recorded is recorded. */
export type CaptureMode =
  /** A game is running: one from Settings → Games, or one Clipper knows. */
  | { kind: 'game'; name: string }
  /** No game is running: the desktop, as set in Settings → Games. */
  | { kind: 'desktop' }
  /** Picked by hand, until Clipper restarts or the window closes. */
  | { kind: 'pinned' }
  /** No game is running, and the desktop isn't recorded without one. */
  | { kind: 'waiting' };

/** Mirrors `SeenGame` in src-tauri/src/seen_games.rs: a game Clipper detected and recorded. */
export type SeenGame = {
  /** Its executable's file name, as Settings → Games matches it. */
  exe: string;
  name: string;
  /** When it last started being recorded, in milliseconds since the Unix epoch. */
  lastSeen: number;
};

/** Mirrors `GameListInfo` in src-tauri/src/game_list.rs: the list of games Clipper knows. */
export type GameListInfo = {
  /** The list's date; empty when Clipper has no list. */
  version: string;
  games: number;
};

/** Mirrors `AudioSource` in crates/capture/src/audio.rs: one audio track. */
export type AudioSource =
  | { kind: 'desktop' }
  | { kind: 'microphone'; device: string | null }
  /** One process, e.g. the recorded game. */
  | { kind: 'app'; pid: number; name: string }
  /** Whichever process runs one of `exes`, whenever it's running, e.g. Discord. */
  | { kind: 'program'; name: string; exes: string[] };

/** Mirrors `TrackState` in crates/capture/src/audio.rs. */
export type TrackState =
  | { state: 'starting' }
  | { state: 'live' }
  /** Silent until something expected happens, e.g. Discord starting. */
  | { state: 'waiting'; reason: string }
  /** Silent because something's wrong, e.g. the chosen microphone isn't connected. */
  | { state: 'unavailable'; reason: string };

/** Mirrors `InputDevice` in crates/capture/src/audio.rs. */
export type InputDevice = {
  id: string;
  name: string;
  isDefault: boolean;
  isCommunicationsDefault: boolean;
};

/** Mirrors `VoiceTest` in src-tauri/src/voice_test.rs: a voice test, cleaned at every strength. */
export type VoiceTest = {
  /** How far the voice was over its noise, in dB; null if it couldn't be told. */
  snrDb: number | null;
  /** The strength Automatic would pick for it, in dB. */
  autoDb: number;
  /** The recording as it was, then at each strength, strongest first. */
  takes: VoiceTake[];
};

/** Mirrors `VoiceTake` in src-tauri/src/voice_test.rs. */
export type VoiceTake = {
  /** The most the noise was turned down by, in dB; null for the recording as it was. */
  strengthDb: number | null;
  /** The WAV, playable through the asset protocol (`convertFileSrc`). */
  path: string;
};

/** Mirrors `VideoState` in crates/capture/src/video/pacer.rs. */
export type VideoState =
  /** The window, as it draws. */
  | 'live'
  /** The window is minimized: clips show a "Window not in focus" card. */
  | 'notInFocus'
  /** The window hasn't sent a new frame for a few seconds: clips show its last one. */
  | 'noFrames';

/** Mirrors `LibraryFolders` in src-tauri/src/library.rs: where clips go now. */
export type LibraryFolders = {
  /** `Videos\Clipper`, used when no other folder's picked. */
  defaultRoot: string;
  root: string;
  /** Where the save shortcut saves clips. */
  originals: string;
  cuts: string;
};

/** Mirrors `Status` in src-tauri/src/lib.rs. */
export type CaptureStatus = {
  version: string;
  bufferSeconds: number;
  recording: boolean;
  /** What's recorded, or null while waiting for a game (or after a window closes). */
  source: CaptureSource | null;
  /** Why it's recorded; null until Clipper's first looked for games. */
  mode: CaptureMode | null;
  /** The tracks being recorded, in the order they're saved (after the mix). */
  tracks: AudioSource[];
  /** Each track's state, in the order of `tracks`. */
  trackStates: TrackState[];
  bufferedSeconds: number;
  /** What the video shows, or null when not recording. */
  videoState: VideoState | null;
  lastError: string | null;
  library: LibraryFolders;
  /** The shortcut that saves a clip, as it's written for people, like `Alt+F9`. */
  shortcut: string;
  /** False when Windows wouldn't give Clipper the shortcut, so pressing it does nothing. */
  shortcutAvailable: boolean;
};

/** Mirrors `ClipEvent` in src-tauri/src/lib.rs. */
export type ClipEvent = {
  path: string | null;
  error: string | null;
};

/** Mirrors `ClipState` in src-tauri/src/clips/store.rs. */
export type ClipState =
  /** Saved, and not uploading unless asked (uploads were off). */
  | 'saved'
  /** Waiting its turn, or for the server or a sign-in (`error` says which). */
  | 'queued'
  | 'uploading'
  /** Uploaded and sent to be processed. */
  | 'sent'
  /** Won't upload as it is; `error` says why. */
  | 'failed';

/** Mirrors `Clip` in src-tauri/src/clips/store.rs: a saved clip and its upload. */
export type Clip = {
  id: number;
  path: string;
  /** Local time with no offset, like `2026-12-05T21:04:11`. */
  savedAt: string;
  game: string | null;
  state: ClipState;
  error: string | null;
  /** Known once its upload starts. */
  sizeBytes: number | null;
  durationSec: number | null;
  uploadedBytes: number;
  /** Its ID in clipper-service, once it's been created there. */
  clipId: string | null;
};

/** Mirrors `LocalClip` in src-tauri/src/clips/mod.rs: a clip on this PC that hasn't been sent. */
export type LocalClip = {
  id: number;
  path: string;
  /** Local time with no offset, like `2026-12-05T21:04:11`. */
  savedAt: string;
  game: string | null;
  durationSec: number | null;
  sizeBytes: number;
  /** A JPEG of a frame from its middle, once one's been made. */
  thumbnail: string | null;
  /**
   * Any state but `sent`: `saved` (not asked to upload), `queued` or `uploading` while it's on
   * its way up (after which it's deleted), or `failed`, with `error` saying why.
   */
  state: ClipState;
  error: string | null;
};

/** Mirrors `LocalCut` in src-tauri/src/clips/store.rs: a cut made on this PC. */
export type LocalCut = {
  id: number;
  path: string;
  title: string;
  /** One of clipper-service's categories. */
  category: string;
  game: string | null;
  /** When the clip it's from was recorded, like `Clip.savedAt`. */
  recordedAt: string | null;
  /** The clip it's from, which may since have been deleted or uploaded. */
  sourceClipId: number | null;
  sourcePath: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  thumbnail: string | null;
  createdAt: string;
};

/** Mirrors `LocalEdit` in src-tauri/src/clips/cuts.rs: a cut to make of a clip on this PC. */
export type LocalEdit = {
  startSec: number;
  endSec: number;
  title: string;
  category: string;
};

/** Mirrors `ClipList` in src-tauri/src/clips/mod.rs. */
export type ClipList = {
  /** False when the build doesn't know where to upload (no CLIPPER_SERVICE_URL). */
  uploadsConfigured: boolean;
  /** True while a game from the list is being recorded: queued clips wait until it isn't. */
  waitingForGame: boolean;
  /** The most recent first. */
  clips: Clip[];
};

/** Mirrors `PipelineStage` in the clipper contracts (pipeline.ts). */
export type PipelineStage =
  | 'proxying'
  | 'analyzing'
  | 'awaiting_original'
  | 'cutting'
  | 'ready'
  | 'nothing_found'
  | 'failed'
  | 'cancelled';

/** Mirrors `Cut` in the clipper contracts: a moment found, and where its cut is in S3. */
export type Cut = {
  /** Its share page is `/clips/<cutId>` on the clips site. */
  cutId: string;
  index: number;
  startSec: number;
  endSec: number;
  title: string;
  category: 'funny' | 'clutch' | 'skill' | 'fail' | 'chaos' | 'other';
  confidence: number;
  bucket: string;
  key: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
};

/** Mirrors `ClipStatus` in the clipper contracts: a sent clip as clipper-service has it. */
export type ClipStatus = {
  clipId: string;
  checksumCrc64nvme?: string;
  durationSec: number;
  game?: string;
  recordedAt?: string;
  /** Where its original is, for the editor: missing until it's uploaded. */
  original?: 'processing' | 'ready' | 'cutting' | 'deleted';
  pipeline?: {
    stage: PipelineStage;
    clipJobId: string;
    runId: string;
    error?: string;
    failedAt?: PipelineStage;
    cuts: Cut[];
    /** ISO 8601. */
    updatedAt: string;
  };
};

/** Mirrors `Results` in src-tauri/src/results.rs: the sent clips' results, polled from clipper-service. */
export type Results =
  /** Built without a clipper-service URL. */
  | { state: 'unconfigured' }
  | { state: 'connecting' }
  | { state: 'signedOut' }
  /** Signed in, without a `clipper` grant. */
  | { state: 'noAccess' }
  /** The signed-in user's latest clips, by clip ID. */
  | { state: 'live'; clips: Record<string, ClipStatus> }
  | { state: 'unavailable'; message: string };

/** Mirrors `AccountStatus` in src-tauri/src/account/mod.rs. */
export type AccountStatus =
  /** Built without a Convex URL, so there's nothing to sign in to. */
  | { state: 'unconfigured' }
  | { state: 'signedOut' }
  /** `hasAccess`: whether the account has a `clipper` grant. */
  | { state: 'signedIn'; email: string; hasAccess: boolean }
  /** Signed in, but the server couldn't be reached to say more. */
  | { state: 'unreachable'; message: string };

/**
 * Mirrors `StepResult` in src-tauri/src/account/mod.rs. `codeSent`: a code was emailed, to verify
 * the address or to reset the password. A step that fails rejects with a message to show.
 */
export type StepResult = 'signedIn' | 'codeSent';

/** Mirrors `ServiceRequest` in src-tauri/src/service_proxy.rs. */
export type ServiceRequest = {
  method: string;
  /** The path and query on clipper-service, like `/api/library?page=2`. */
  path: string;
  headers: [string, string][];
  body: string | null;
};

/** Mirrors `ServiceResponse` in src-tauri/src/service_proxy.rs. */
export type ServiceResponse = {
  status: number;
  headers: [string, string][];
  body: string;
};

/** Typed wrappers for the Rust commands registered in src-tauri/src/lib.rs. */
export const commands = {
  getStatus: () => invoke<CaptureStatus>('get_status'),
  listWindows: () => invoke<WindowInfo[]>('list_capture_windows'),
  /**
   * Records `source` whatever games are running, until Clipper restarts or the window closes;
   * null unpins it. The buffer starts over.
   */
  setPin: (source: CaptureSource | null) => invoke<void>('set_pin', { source }),
  /** Sends the settings to the recorder. Mirrored by `Settings` in src-tauri/src/settings.rs. */
  applySettings: (settings: SettingsState) =>
    invoke<void>('apply_settings', { settings }),
  /**
   * Changes the shortcut that saves a clip (null for the default). Rejects with why if it can't be
   * used, keeping the one before.
   */
  setSaveShortcut: (shortcut: string | null) =>
    invoke<void>('set_save_shortcut', { shortcut }),
  /** Lets go of the save shortcut while another's being picked, so pressing it reaches the UI. */
  pauseSaveShortcut: () => invoke<void>('pause_save_shortcut'),
  resumeSaveShortcut: () => invoke<void>('resume_save_shortcut'),
  /** The games Clipper detected and recorded, most recently seen first. */
  listSeenGames: () => invoke<SeenGame[]>('list_seen_games'),
  clearSeenGames: () => invoke<void>('clear_seen_games'),
  getGameListInfo: () => invoke<GameListInfo>('get_game_list_info'),
  /** Each track's recent peak, 0 to 1, in the order of `CaptureStatus.tracks`. */
  getLevels: () => invoke<number[]>('get_levels'),
  listMicrophones: () => invoke<InputDevice[]>('list_microphones'),
  /**
   * Records a few seconds from the chosen microphone and cleans it at every voice isolation
   * strength. Resolves once it's recorded and cleaned.
   */
  testVoice: () => invoke<VoiceTest>('test_voice'),
  /** Starts saving; the result arrives as a clip event. */
  saveClip: () => invoke<void>('save_clip'),
  listClips: () => invoke<ClipList>('list_clips'),
  /** The clips on this PC that haven't been uploaded, newest first. */
  listLocalClips: () => invoke<LocalClip[]>('list_local_clips'),
  /** Deletes a clip that hasn't been uploaded from this PC. */
  deleteLocalClip: (id: number) => invoke<void>('delete_local_clip', { id }),
  /** Cuts part of a clip on this PC into the library's `cuts` folder, keeping the clip. */
  cutLocalClip: (id: number, edit: LocalEdit) =>
    invoke<LocalCut>('cut_local_clip', { id, edit }),
  /** The cuts made on this PC whose files are still there, newest first. */
  listLocalCuts: () => invoke<LocalCut[]>('list_local_cuts'),
  deleteLocalCut: (id: number) => invoke<void>('delete_local_cut', { id }),
  /** Shows a cut made on this PC in Explorer. */
  revealLocalCut: (id: number) => invoke<void>('reveal_local_cut', { id }),
  /** Saves a copy of a clip on this PC where the user picks; false if they cancel. */
  saveLocalClipAs: (id: number) =>
    invoke<boolean>('save_local_clip_as', { id }),
  /** Saves a copy of a cut made on this PC where the user picks; false if they cancel. */
  saveLocalCutAs: (id: number) => invoke<boolean>('save_local_cut_as', { id }),
  /** Queues a clip to upload: one that wasn't, or whose upload failed. */
  uploadClip: (id: number) => invoke<void>('upload_clip', { id }),
  getResults: () => invoke<Results>('get_results'),

  accountStatus: () => invoke<AccountStatus>('account_status'),
  signIn: (email: string, password: string) =>
    invoke<StepResult>('sign_in', { email, password }),
  /** Says why first if the email can't sign up (not invited, or already has an account). */
  signUp: (email: string, password: string) =>
    invoke<StepResult>('sign_up', { email, password }),
  verifyEmail: (email: string, code: string) =>
    invoke<StepResult>('verify_email', { email, code }),
  requestPasswordReset: (email: string) =>
    invoke<StepResult>('request_password_reset', { email }),
  resetPassword: (email: string, code: string, newPassword: string) =>
    invoke<StepResult>('reset_password', { email, code, newPassword }),
  signOut: () => invoke<void>('sign_out'),
  /**
   * Opens clipper-web to sign in there. Its **Open in Clipper** signs Clipper in, which
   * `onAccountChanged` hears, or `onWebSignInFailed` says why not.
   */
  startWebSignIn: () => invoke<void>('start_web_sign_in'),

  /**
   * Sends a request to clipper-service as the signed-in user, anonymously when signed out. Rejects
   * only when it couldn't be sent or answered. Use `serviceFetch` or `clipperService` rather than
   * calling it directly.
   */
  sendServiceRequest: (request: ServiceRequest) =>
    invoke<ServiceResponse>('send_service_request', { request }),
  /** clipper-web's URL, which share links point at; null when this build doesn't know it. */
  getWebUrl: () => invoke<string | null>('get_web_url'),

  /**
   * Opens a folder in Explorer: one of the library's (made if it isn't there yet), or another
   * that's there, like the library folder before it was changed.
   */
  openFolder: (path: string) => invoke<void>('open_folder', { path }),
  /** Asks for a folder, starting in `start`; null if the dialog's cancelled. */
  pickFolder: (start: string | null) =>
    invoke<string | null>('pick_folder', { start }),

  /** Whether there's a newer version of Clipper, and how its download's going. */
  getUpdateStatus: () => invoke<UpdateStatus>('get_update_status'),
  /** Checks for an update now rather than at the next interval. */
  checkForUpdate: () => invoke<void>('check_for_update'),
  /** Downloads the available update in the background. */
  downloadUpdate: () => invoke<void>('download_update'),
  /**
   * Installs the downloaded update: Clipper ends and the installer starts the new version, so
   * this only settles (rejecting) if it couldn't.
   */
  installUpdate: () => invoke<void>('install_update'),
};

/** Mirrors `DevInfo` in src-tauri/src/dev.rs. Never the dev user's password. */
export type DevInfo = {
  /** Whether both the dev user's email and password are set. */
  configured: boolean;
  email: string | null;
  autoSignIn: boolean;
  convexUrl: string | null;
  account: AccountStatus;
};

/**
 * The Rust commands only debug builds have (src-tauri/src/dev.rs), which refuse to run except as
 * Clipper Dev. Apart from `commands` so a production bundle, which never imports them, drops them.
 */
export const devCommands = {
  devInfo: () => invoke<DevInfo>('dev_info'),
  /** Signs in as the dev user, with the password Rust reads from .env.local. */
  devSignIn: () => invoke<StepResult>('dev_sign_in'),
  devSignOut: () => invoke<void>('dev_sign_out'),
};

/** Mirrors `UpdateStatus` in src-tauri/src/updater.rs. */
export type UpdateStatus = {
  currentVersion: string;
  /** Off in a build that doesn't update itself (a development build). */
  enabled: boolean;
  checking: boolean;
  /** When it last asked, in milliseconds since the Unix epoch. */
  lastChecked: number | null;
  /** Why the last check failed, until one succeeds. */
  checkError: string | null;
  /** The newer version there is, if any. */
  update: AvailableUpdate | null;
};

/** Mirrors `AvailableUpdate` in src-tauri/src/updater.rs. */
export type AvailableUpdate = {
  version: string;
  /** The release's notes (Markdown). */
  notes: string | null;
  /** When it was released (RFC 3339). */
  date: string | null;
  download: UpdateDownload;
};

/** Mirrors `Download` in src-tauri/src/updater.rs. */
export type UpdateDownload =
  | { state: 'notStarted' }
  | { state: 'downloading'; downloaded: number; total: number | null }
  /** Downloaded and verified: ready to install. */
  | { state: 'ready' }
  | { state: 'failed'; message: string }
  /** The installer's starting, and Clipper's about to end. */
  | { state: 'installing' };

/** Calls `handler` for every clip saved or failed, from the button or the shortcut. */
export function onClip(handler: (event: ClipEvent) => void) {
  const unlisten = [
    listen<ClipEvent>('clip-saved', (e) => handler(e.payload)),
    listen<ClipEvent>('clip-failed', (e) => handler(e.payload)),
  ];
  return () => unlisten.forEach((p) => p.then((stop) => stop()));
}

/** Calls `handler` whenever a clip is added or its upload moves on. */
export function onClipsChanged(handler: () => void) {
  const unlisten = listen('clips-changed', handler);
  return () => void unlisten.then((stop) => stop());
}

/**
 * Calls `handler` whenever someone signs in or the session ends (signed out here or elsewhere, or
 * expired).
 */
export function onAccountChanged(handler: () => void) {
  const unlisten = listen('account-changed', handler);
  return () => void unlisten.then((stop) => stop());
}

/** Why signing in from the browser (`startWebSignIn`) failed, after its link came back. */
export function onWebSignInFailed(handler: (message: string) => void) {
  const unlisten = listen<string>('web-sign-in-failed', (e) =>
    handler(e.payload),
  );
  return () => void unlisten.then((stop) => stop());
}

/**
 * Calls `handler` with the update status whenever it changes, and `onListening` once it's
 * listening.
 */
export function onUpdateChanged(
  handler: (status: UpdateStatus) => void,
  onListening?: () => void,
) {
  const unlisten = listen<UpdateStatus>('update-changed', (e) =>
    handler(e.payload),
  );
  if (onListening) void unlisten.then(() => onListening());
  return () => void unlisten.then((stop) => stop());
}

/** Calls `handler` whenever the games Clipper detected change. */
export function onSeenGamesChanged(handler: () => void) {
  const unlisten = listen('seen-games-changed', handler);
  return () => void unlisten.then((stop) => stop());
}

/** Calls `handler` whenever the sent clips' results change. */
export function onResultsChanged(handler: () => void) {
  const unlisten = listen('results-changed', handler);
  return () => void unlisten.then((stop) => stop());
}

/**
 * Calls `handler` when Rust hides or shows the window (closing it hides it when the window's kept
 * loaded). A hidden window's page still runs, and still reads as visible to the page itself.
 */
export function onWindowVisibility(handler: (visible: boolean) => void) {
  const unlisten = listen<boolean>('window-visibility', (e) =>
    handler(e.payload),
  );
  return () => void unlisten.then((stop) => stop());
}
