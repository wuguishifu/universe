import { FolderOpen, Info } from 'lucide-react';
import { useId, useState } from 'react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Switch,
} from '@libs/web-ui';

import { selectCapture } from '../../capture/store/capture-slice';
import { useAppDispatch, useAppSelector } from '../../store';
import { commands } from '../../tauri/lib/commands';
import {
  selectSettings,
  setKeepWindowLoaded,
  setLibraryFolder,
} from '../store/settings-slice';

/** How Clipper's window behaves. Closing it always leaves Clipper running in the tray. */
export function GeneralSettings() {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">General</h2>
        <p className="text-muted-foreground text-sm">
          Closing this window leaves Clipper recording in the tray. Quit it from
          the tray icon's menu.
        </p>
      </div>
      <LibraryFolder />
      <KeepWindowLoaded />
    </section>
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
          It opens faster and where you left off, but uses about 100 MB more
          memory while it's closed.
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
  /** The folder before it was changed here, where the clips saved until then still are. */
  const [previous, setPrevious] = useState<string>();
  const [error, setError] = useState<string>();
  if (!library) return null;

  const change = (folder: string | null) => {
    const next = folder ?? library.defaultRoot;
    if (sameFolder(next, library.root)) return;
    setPrevious((before) =>
      before && sameFolder(before, next) ? undefined : (before ?? library.root),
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
            Clips you save go in its{' '}
            <span className="font-mono">originals</span> folder, and cuts you
            make from them in <span className="font-mono">cuts</span>.
          </p>
          <p className="text-sm break-all">{library.root}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void commands
                .pickFolder(library.root)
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
      {previous && (
        <Alert>
          <Info aria-hidden />
          <AlertTitle>Clips already saved weren't moved</AlertTitle>
          <AlertDescription>
            <p>
              New clips and cuts go in the new folder. The ones saved until now
              are still in <span className="break-all">{previous}</span>: move
              its <span className="font-mono">originals</span> and{' '}
              <span className="font-mono">cuts</span> folders into the new one
              if you want them there.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void open(previous)}
              >
                <FolderOpen aria-hidden />
                Open the old folder
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void open(library.root)}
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
