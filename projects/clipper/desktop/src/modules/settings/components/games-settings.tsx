import { Gamepad2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';

import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import { commands, type WindowInfo } from '../../tauri/lib/commands';
import {
  addGame,
  type Game,
  removeGame,
  renameGame,
  selectSettings,
  setRecordDesktop,
} from '../store/settings-slice';

import { RecordingNotice } from './recording-notice-setting';

/** The games recorded whenever they're running, and what's recorded when none is. */
export function GamesSettings() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-base font-semibold">Games</h2>
          <p className="text-muted-foreground text-sm">
            Clipper records a game from this list whenever it&apos;s running, a few
            seconds after its window opens. Start a game, then add it here. Every time
            Clipper switches games (or stops recording), the replay buffer will be reset.
          </p>
        </div>
        <GameList />
        <AddRunningApp />
      </section>
      <RecordDesktop />
      <RecordingNotice />
    </div>
  );
}

function GameList() {
  const { games } = useAppSelector(selectSettings);
  if (games.list.length === 0) {
    return (
      <p className="text-muted-foreground bg-card rounded-lg border p-4 text-sm">
        No games yet.
      </p>
    );
  }
  return (
    <ul className="bg-card divide-y rounded-lg border">
      {games.list.map((game) => (
        <GameRow key={game.exe} game={game} />
      ))}
    </ul>
  );
}

function GameRow({ game }: { game: Game }) {
  const dispatch = useAppDispatch();
  const [name, setName] = useState(game.name);
  useEffect(() => setName(game.name), [game.name]);

  // Saved when it's left, not on every key: each change goes to the recorder.
  const save = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== game.name) {
      dispatch(renameGame({ exe: game.exe, name: trimmed }));
    } else {
      setName(game.name);
    }
  };

  return (
    <li className="flex items-center gap-3 p-3">
      <Gamepad2 className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Input
          aria-label={`Name for ${game.exe}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <span className="text-muted-foreground truncate text-xs">
          {game.exe}
        </span>
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Remove ${game.name}`}
        title="Remove"
        onClick={() => dispatch(removeGame(game.exe))}
      >
        <Trash2 aria-hidden />
      </Button>
    </li>
  );
}

/** Adds a game from the apps that have a window open now. */
function AddRunningApp() {
  const dispatch = useAppDispatch();
  const { games } = useAppSelector(selectSettings);
  const [windows, setWindows] = useState<WindowInfo[]>([]);

  const refresh = useCallback(() => {
    commands.listWindows().then(setWindows, () => setWindows([]));
  }, []);
  useEffect(refresh, [refresh]);

  // One per app, leaving out the ones already listed.
  const listed = new Set(games.list.map((g) => g.exe.toLowerCase()));
  const apps = windows.filter(
    (w, i) =>
      w.exe &&
      !listed.has(w.exe.toLowerCase()) &&
      windows.findIndex((o) => o.exe === w.exe) === i,
  );

  const add = (exe: string) => {
    const window = apps.find((w) => w.exe === exe);
    if (window) dispatch(addGame({ exe, name: window.title.trim() || exe }));
  };

  return (
    // Keyed on the list, so it empties again once a game's added.
    <Select key={games.list.length} value="" onValueChange={add}>
      <SelectTrigger className="w-full" onFocus={refresh} size="default">
        <SelectValue placeholder="Add a running app…" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {apps.length === 0 ? (
            <SelectItem value="none" disabled>
              No other apps have a window open
            </SelectItem>
          ) : (
            apps.map((w) => (
              <SelectItem key={w.exe} value={w.exe}>
                {w.title} ({w.exe})
              </SelectItem>
            ))
          )}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function RecordDesktop() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { games } = useAppSelector(selectSettings);
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">When no game is running</h2>
      </div>
      <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor={id} className="text-sm font-medium">
            Record the desktop
          </label>
          <p className="text-muted-foreground text-sm">
            If this is enabled, Clipper will start recording your primary monitor
            and audio shortly after you close your game. Like switching games,
            this will restart the replay buffer.
          </p>
        </div>
        <Switch
          id={id}
          className="mt-0.5"
          checked={games.recordDesktop}
          onCheckedChange={(on) => dispatch(setRecordDesktop(on))}
        />
      </div>
    </section>
  );
}
