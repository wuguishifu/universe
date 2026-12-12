import { Ban, Gamepad2, Radar, Trash2, Undo2 } from 'lucide-react';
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
import {
  commands,
  type SeenGame,
  type WindowInfo,
} from '../../tauri/lib/commands';
import { useGameListInfo, useSeenGames } from '../hooks/use-seen-games';
import {
  addGame,
  type Game,
  gameMode,
  removeGame,
  renameGame,
  sameExe,
  selectSettings,
  setDetectGames,
  setRecordDesktop,
} from '../store/settings-slice';

import { RecordingNotice } from './recording-notice-setting';

/** What's recorded: games Clipper knows, the user's own, and what's recorded when none is. */
export function GamesSettings() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-base font-semibold">Games</h2>
          <p className="text-muted-foreground text-sm">
            Clipper records a game whenever it&apos;s running, a few seconds
            after its window opens. Every time Clipper switches games (or stops
            recording), the replay buffer will be reset.
          </p>
        </div>
        <DetectGames />
      </section>
      <YourGames />
      <DetectedGames />
      <IgnoredGames />
      <RecordDesktop />
      <RecordingNotice />
    </div>
  );
}

function DetectGames() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { games } = useAppSelector(selectSettings);
  const info = useGameListInfo();
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Detect games automatically
        </label>
        <p className="text-muted-foreground text-sm">
          Records the games Clipper knows
          {info && info.games > 0
            ? ` (${info.games.toLocaleString()} of them)`
            : ''}{' '}
          as well as your own. Off, Clipper only records the games you add.
        </p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={games.detect}
        onCheckedChange={(on) => dispatch(setDetectGames(on))}
      />
    </div>
  );
}

function YourGames() {
  const { games } = useAppSelector(selectSettings);
  const recorded = games.list.filter((g) => gameMode(g) === 'record');
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Your games</h2>
        <p className="text-muted-foreground text-sm">
          Always recorded, by the name you give them. Start a game Clipper
          doesn&apos;t detect, then add it here.
        </p>
      </div>
      {recorded.length === 0 ? (
        <p className="text-muted-foreground bg-card rounded-lg border p-4 text-sm">
          No games yet.
        </p>
      ) : (
        <ul className="bg-card divide-y rounded-lg border">
          {recorded.map((game) => (
            <GameRow key={game.exe} game={game} />
          ))}
        </ul>
      )}
      <AddRunningApp />
    </section>
  );
}

/** A name that's saved when it's left, not on every key: each change goes to the recorder. */
function NameInput({
  exe,
  name,
  onSave,
}: {
  exe: string;
  name: string;
  onSave: (name: string) => void;
}) {
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  const save = () => {
    const trimmed = value.trim();
    if (trimmed && trimmed !== name) {
      onSave(trimmed);
    } else {
      setValue(name);
    }
  };
  return (
    <Input
      aria-label={`Name for ${exe}`}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

function GameRow({ game }: { game: Game }) {
  const dispatch = useAppDispatch();
  return (
    <li className="flex items-center gap-3 p-3">
      <Gamepad2 className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <NameInput
          exe={game.exe}
          name={game.name}
          onSave={(name) => dispatch(renameGame({ exe: game.exe, name }))}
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

  // One per app, leaving out the ones already recorded. An ignored one can be added, which
  // replaces ignoring it.
  const recorded = new Set(
    games.list
      .filter((g) => gameMode(g) === 'record')
      .map((g) => g.exe.toLowerCase()),
  );
  const apps = windows.filter(
    (w, i) =>
      w.exe &&
      !recorded.has(w.exe.toLowerCase()) &&
      windows.findIndex((o) => o.exe === w.exe) === i,
  );

  const add = (exe: string) => {
    const window = apps.find((w) => w.exe === exe);
    if (window) {
      dispatch(
        addGame({ exe, name: window.title.trim() || exe, mode: 'record' }),
      );
    }
  };

  return (
    // Keyed on the list, so it empties again once a game's added.
    <Select key={recorded.size} value="" onValueChange={add}>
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

/** The games Clipper detected and recorded, to rename (which adds them to yours) or ignore. */
function DetectedGames() {
  const { games } = useAppSelector(selectSettings);
  const seen = useSeenGames();
  // A game the user has made a choice for is in their games or ignored instead.
  const detected = seen.filter(
    (s) => !games.list.some((g) => sameExe(g.exe, s.exe)),
  );
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Detected</h2>
          <p className="text-muted-foreground text-sm">
            Games Clipper has detected and recorded. Rename one to keep it in
            your games, or ignore it so it&apos;s never recorded.
          </p>
        </div>
        {seen.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void commands.clearSeenGames()}
          >
            Clear
          </Button>
        )}
      </div>
      {detected.length === 0 ? (
        <p className="text-muted-foreground bg-card rounded-lg border p-4 text-sm">
          {games.detect ? 'Nothing detected yet.' : 'Detecting games is off.'}
        </p>
      ) : (
        <ul className="bg-card divide-y rounded-lg border">
          {detected.map((game) => (
            <DetectedRow key={game.exe} game={game} />
          ))}
        </ul>
      )}
    </section>
  );
}

function DetectedRow({ game }: { game: SeenGame }) {
  const dispatch = useAppDispatch();
  return (
    <li className="flex items-center gap-3 p-3">
      <Radar className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <NameInput
          exe={game.exe}
          name={game.name}
          onSave={(name) =>
            dispatch(addGame({ exe: game.exe, name, mode: 'record' }))
          }
        />
        <span className="text-muted-foreground truncate text-xs">
          {game.exe} · last played{' '}
          {new Date(game.lastSeen).toLocaleDateString()}
        </span>
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Ignore ${game.name}`}
        title="Ignore"
        onClick={() =>
          dispatch(addGame({ exe: game.exe, name: game.name, mode: 'ignore' }))
        }
      >
        <Ban aria-hidden />
      </Button>
    </li>
  );
}

/** Programs never recorded, even when Clipper knows them as games. */
function IgnoredGames() {
  const dispatch = useAppDispatch();
  const { games } = useAppSelector(selectSettings);
  const ignored = games.list.filter((g) => gameMode(g) === 'ignore');
  if (ignored.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Ignored</h2>
        <p className="text-muted-foreground text-sm">
          Never recorded, even though Clipper detects them.
        </p>
      </div>
      <ul className="bg-card divide-y rounded-lg border">
        {ignored.map((game) => (
          <li key={game.exe} className="flex items-center gap-3 p-3">
            <Ban
              className="text-muted-foreground size-4 shrink-0"
              aria-hidden
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{game.name}</span>
              <span className="text-muted-foreground truncate text-xs">
                {game.exe}
              </span>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Stop ignoring ${game.name}`}
              title="Stop ignoring"
              onClick={() => dispatch(removeGame(game.exe))}
            >
              <Undo2 aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
    </section>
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
            If this is enabled, Clipper will start recording your primary
            monitor and audio shortly after you close your game. Like switching
            games, this will restart the replay buffer.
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
