import { FolderOpen, Info } from 'lucide-react';
import { useId, useState } from 'react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@libs/web-ui';

import { selectCapture } from '../../capture/store/capture-slice';
import { useAppDispatch, useAppSelector } from '../../store';
import { commands } from '../../tauri/lib/commands';
import {
  selectSettings,
  setKeepWindowLoaded,
  setLibraryFolder,
  setStartup,
  setTheme,
  type Startup,
  type Theme,
} from '../store/settings-slice';

import { RecordingNotice } from './recording-notice-setting';
import { SaveShortcut } from './save-shortcut';

const startupOptions: { value: Startup; label: string }[] = [
  { value: 'off', label: "Don't launch" },
  { value: 'open', label: 'Launch' },
  { value: 'minimized', label: 'Launch minimized' },
];

const themeOptions: { value: Theme; label: string }[] = [
  { value: 'system', label: 'Use system setting' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function GeneralSettings() {
  return (
    <div className="flex flex-col gap-8">
      <General />
      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">App</h2>
        <RecordingNotice />
      </section>
    </div>
  );
}

/** How Clipper's window behaves. Closing it always leaves Clipper running in the tray. */
function General() {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">General</h2>
        <p className="text-muted-foreground text-sm">
          Closing this window will minimize it to the tray so it can continue recording.
          You can fully quit Clipper by right clicking on the tray icon.
        </p>
      </div>
      <Appearance />
      <SaveShortcut />
      <LibraryFolder />
      <LaunchAtStartup />
      <KeepWindowLoaded />
    </section>
  );
}

function Appearance() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { general } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Appearance
        </label>
        <p className="text-muted-foreground text-sm">
          Show Clipper in light or dark mode, or match Windows.
        </p>
      </div>
      <Select
        value={general.theme}
        onValueChange={(v) => {
          const option = themeOptions.find((o) => o.value === v);
          if (option) dispatch(setTheme(option.value));
        }}
      >
        <SelectTrigger id={id} className="w-52 shrink-0" size="default">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {themeOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

function LaunchAtStartup() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { general } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Launch at startup
        </label>
        <p className="text-muted-foreground text-sm">
          Start Clipper when you sign in to Windows, so it's recording before
          you open a game. Minimized, it starts in the tray without opening
          this window.
        </p>
      </div>
      <Select
        value={general.startup}
        onValueChange={(v) => {
          const option = startupOptions.find((o) => o.value === v);
          if (option) dispatch(setStartup(option.value));
        }}
      >
        <SelectTrigger id={id} className="w-52 shrink-0" size="default">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {startupOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

function KeepWindowLoaded() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { general } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Keep Clipper's window loaded when it's closed
        </label>
        <p className="text-muted-foreground text-sm">
        Enabling this will make Clipper open faster and where you left off. If you
        disable this option, closing Clipper will destroy its window and free around
        100 MB of ram. Clipper will still record and process clips either way.
        </p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={general.keepWindowLoaded}
        onCheckedChange={(on) => dispatch(setKeepWindowLoaded(on))}
      />
    </div>
  );
}

/**
 * Where clips are saved: the library folder, with `originals` and `cuts` in it. Changing it only
 * changes where new files go, so it says where the ones saved until then still are.
 */
function LibraryFolder() {
  const dispatch = useAppDispatch();
  const library = useAppSelector(selectCapture).status?.library;
  const { library: setting } = useAppSelector(selectSettings);
  /** Each folder left by a change here, oldest first: clips saved until then are still there. */
  const [previous, setPrevious] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  if (!library) return null;
  // From the setting rather than the status, which only catches up on its next poll.
  const current = setting.folder ?? library.defaultRoot;

  const change = (folder: string | null) => {
    const next = folder ?? library.defaultRoot;
    if (sameFolder(next, current)) return;
    setPrevious((before) =>
      [...before.filter((f) => !sameFolder(f, current)), current].filter(
        (f) => !sameFolder(f, next),
      ),
    );
    dispatch(
      setLibraryFolder(
        folder && !sameFolder(folder, library.defaultRoot) ? folder : null,
      ),
    );
  };
  const open = (path: string) =>
    commands.openFolder(path).then(
      () => setError(undefined),
      (e: unknown) => setError(String(e)),
    );

  return (
    <div className="bg-card flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">Library folder</span>
          <p className="text-muted-foreground text-sm">
            Clips you save go into the <span className='text-foreground'>originals</span> folder. Once you edit the clip,
            the edits will be saved to the <span className='text-foreground'>cuts</span> folder.
          </p>
          <p className="text-sm break-all">{current}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void commands
                .pickFolder(current)
                .then((folder) => folder && change(folder))
            }
          >
            Change…
          </Button>
          {setting.folder !== null && (
            <Button variant="ghost" size="sm" onClick={() => change(null)}>
              Use default
            </Button>
          )}
        </div>
      </div>
      {previous.length > 0 && (
        <Alert>
          <Info aria-hidden />
          <AlertTitle>Clips already saved weren't moved</AlertTitle>
          <AlertDescription>
            <p>
              New clips and cuts go in the new folder. The ones saved until now
              are still where they were: move the{' '}
              <span className="font-mono">originals</span> and{' '}
              <span className="font-mono">cuts</span> folders of{' '}
              {previous.length === 1 ? 'the old one' : 'the old ones'} into the
              new one if you want them there.
            </p>
            <div className="mt-2 flex flex-col items-start gap-2">
              {previous.map((folder) => (
                <Button
                  key={folder}
                  variant="outline"
                  size="sm"
                  className="h-auto max-w-full text-left break-all whitespace-normal"
                  onClick={() => void open(folder)}
                >
                  <FolderOpen aria-hidden />
                  Open {folder}
                </Button>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void open(current)}
              >
                <FolderOpen aria-hidden />
                Open the new folder
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {error && <p className="text-critical text-sm break-words">{error}</p>}
    </div>
  );
}

/** Windows' paths aren't case-sensitive, and a trailing slash doesn't make another folder. */
function sameFolder(a: string, b: string) {
  const normal = (path: string) => path.replace(/[\\/]+$/, '').toLowerCase();
  return normal(a) === normal(b);
}
