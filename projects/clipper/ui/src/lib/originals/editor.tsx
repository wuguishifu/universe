'use client';

import {
  PauseIcon,
  PlayIcon,
  ScissorsIcon,
  SparklesIcon,
  Trash2Icon,
  Volume2Icon,
  VolumeXIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  Kbd,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Spinner,
  Switch,
} from '@libs/web-ui';
import {
  CLIP_CATEGORIES,
  type ClipCategory,
  type CutVisibility,
  type OriginalDetail,
  SEGMENT_LIMITS,
  type Suggestion,
} from '@projects/clipper-contracts';

import { formatDuration } from '../../format';
import { DeleteLocalOriginalDialog } from '../local/local-original-card';
import { useCutLocalOriginal, useLocalCuts } from '../local/queries';
import { localCutsOf } from '../local/view';
import { useVolume } from '../player/use-volume';
import { volumeStore } from '../player/volume';
import {
  type LocalEdit,
  useClipperLocal,
} from '../providers/clipper-local-provider';
import { useClipperUi } from '../providers/clipper-ui-provider';

import { DeleteCutDialog } from './delete-cut-dialog';
import { DeleteOriginalDialog } from './original-actions';
import { useDetectOriginal, useEditOriginal } from './queries';
import { Timeline } from './timeline';
import {
  aiCutsOf,
  canAutoDetect,
  type CutRange,
  defaultRange,
  defaultTitle,
  formatRecordedAt,
  formatTimecode,
  type Handle,
  moveHandle,
  nudgeHandle,
  suggestionRange,
  type TimelineCut,
} from './view';

/** A frame's length until the video's own frames say otherwise. */
const DEFAULT_FRAME_SEC = 1 / 60;

/**
 * Cuts an original by hand: the video, a timeline to pick the cut on, and what the cut is called,
 * what it's about and who sees it. Making the cut asks first, since the original is deleted once
 * the cut's uploaded. Auto detect can suggest moments first: picking one sets the range, title and
 * category, and nothing is cut until the cut is made. While it looks, the original can't be cut or
 * deleted.
 */
export function Editor({
  original,
  videoUrl,
  onVideoError,
  local,
}: {
  original: OriginalDetail;
  videoUrl: string;
  /** The video didn't load: its URL may have expired. */
  onVideoError: () => void;
  /**
   * A recording on this device (see ClipperLocalProvider), by its local ID: it's cut and deleted
   * there, and its cut kept there (not uploaded, so with no visibility)
   * rather than from the service.
   */
  local?: { id: string };
}) {
  const { routes, useNavigate } = useClipperUi();
  const navigate = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [durationSec, setDurationSec] = useState(original.durationSec);
  // A cut that failed starts as it was, to be tried again or changed.
  const [range, setRange] = useState<CutRange>(() =>
    original.edit
      ? { startSec: original.edit.startSec, endSec: original.edit.endSec }
      : defaultRange(original.durationSec),
  );
  const [title, setTitle] = useState(
    () =>
      original.edit?.title ?? defaultTitle(original.game, original.recordedAt),
  );
  const [category, setCategory] = useState<ClipCategory>(
    original.edit?.category ?? 'other',
  );
  const [visibility, setVisibility] = useState<CutVisibility>(
    original.edit?.visibility ?? original.defaultVisibility,
  );
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletingCut, setDeletingCut] = useState<TimelineCut | null>(null);
  // Without a local source, it never loads, and a recording on the device has no cuts drawn.
  const localCuts = useLocalCuts();
  const cuts = local
    ? localCutsOf(localCuts.data ?? [], local.id)
    : aiCutsOf(original);
  const player = usePlayer(video);
  const { actions } = player;
  const detecting = original.status === 'detecting';
  const suggestions =
    original.detect?.state === 'done' ? original.detect.suggestions : [];

  // The handlers below read these through refs, so the keys always act on what's showing.
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const durationRef = useRef(durationSec);
  durationRef.current = durationSec;

  const setHandle = useCallback(
    (handle: Handle, next: CutRange) => {
      rangeRef.current = next;
      setRange(next);
      // The frame the handle's on shows, to put it on the right one.
      actions.pause();
      actions.seek(handle === 'start' ? next.startSec : next.endSec);
    },
    [actions],
  );
  const moveTo = useCallback(
    (handle: Handle, toSec: number) =>
      setHandle(
        handle,
        moveHandle(rangeRef.current, handle, toSec, durationRef.current),
      ),
    [setHandle],
  );
  const pickSuggestion = (suggestion: Suggestion) => {
    const next = suggestionRange(suggestion, durationRef.current);
    rangeRef.current = next;
    setRange(next);
    setTitle(suggestion.title);
    setCategory(suggestion.category);
    actions.pause();
    actions.seek(next.startSec);
  };
  const nudge = useCallback(
    (handle: Handle, deltaSec: number) =>
      setHandle(
        handle,
        nudgeHandle(rangeRef.current, handle, deltaSec, durationRef.current),
      ),
    [setHandle],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !editorKeyTarget(event)) return;
      const v = video.current;
      if (!v) return;
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      if (event.key === ' ' && plain) {
        actions.toggle();
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        actions.play(0);
      } else if (event.key === 'Enter' && plain) {
        actions.play(rangeRef.current.startSec, rangeRef.current.endSec);
      } else if ((event.key === 'i' || event.key === 'I') && plain) {
        moveTo('start', v.currentTime);
      } else if ((event.key === 'o' || event.key === 'O') && plain) {
        moveTo('end', v.currentTime);
      } else if (
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
        plain
      ) {
        // With no handle focused, the arrows step the playhead.
        const step = event.shiftKey ? 1 : actions.frameSec();
        actions.pause();
        actions.seek(
          v.currentTime + (event.key === 'ArrowLeft' ? -step : step),
        );
      } else {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, moveTo]);

  const recorded = original.recordedAt && formatRecordedAt(original.recordedAt);
  const lengthSec = range.endSec - range.startSec;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <h1 className="text-xl font-semibold">Cut a clip</h1>
        <p className="text-sm text-muted-foreground">
          {[original.game ?? 'No game', recorded, formatDuration(durationSec)]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <video
            ref={video}
            src={videoUrl}
            preload="auto"
            playsInline
            className="aspect-video w-full cursor-pointer rounded-lg bg-black"
            onClick={actions.toggle}
            onLoadedMetadata={(event) => {
              const { duration } = event.currentTarget;
              if (Number.isFinite(duration) && duration > 0) {
                setDurationSec(duration);
                // A recording on the device whose length wasn't known yet: the range starts here.
                if (original.durationSec === 0 && !original.edit) {
                  setRange(defaultRange(duration));
                }
              }
              actions.restore();
            }}
            onError={onVideoError}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={player.playing ? 'Pause' : 'Play'}
              title={player.playing ? 'Pause (Space)' : 'Play (Space)'}
              onMouseDown={keepFocus}
              onClick={actions.toggle}
            >
              {player.playing ? <PauseIcon /> : <PlayIcon />}
            </Button>
            <Button
              variant="outline"
              size="sm"
              title="Play the cut (Enter)"
              onMouseDown={keepFocus}
              onClick={() => actions.play(range.startSec, range.endSec)}
            >
              <PlayIcon />
              Play cut
            </Button>
            <span className="text-sm text-muted-foreground tabular-nums">
              {formatTimecode(player.currentSec)} /{' '}
              {formatTimecode(durationSec)}
            </span>
            <div className="ml-auto flex w-36 items-center gap-2">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={player.muted ? 'Unmute' : 'Mute'}
                onClick={() => actions.setMuted(!player.muted)}
              >
                {player.muted || player.volume === 0 ? (
                  <VolumeXIcon />
                ) : (
                  <Volume2Icon />
                )}
              </Button>
              <Slider
                aria-label="Volume"
                min={0}
                max={1}
                step={0.05}
                value={[player.muted ? 0 : player.volume]}
                onValueChange={([value = 0]) => actions.setVolume(value)}
              />
            </div>
          </div>
          {/* Auto detect reads the uploaded original, so a recording on this device can't use it. */}
          {!local && <AutoDetect original={original} onPick={pickSuggestion} />}
          <Timeline
            durationSec={durationSec}
            range={range}
            currentSec={player.currentSec}
            cuts={cuts}
            cutLabel={local ? 'Cut' : "Clipper's cut"}
            onDeleteCut={(cut) => {
              actions.pause();
              setDeletingCut(cut);
            }}
            suggestions={suggestions}
            onPickSuggestion={(index) => {
              const suggestion = suggestions[index];
              if (suggestion) pickSuggestion(suggestion);
            }}
            frameSec={actions.frameSec()}
            onMoveHandle={moveTo}
            onNudgeHandle={nudge}
            onSeek={(sec) => {
              actions.pause();
              actions.seek(sec);
            }}
          />
          <Shortcuts />
        </div>
        <CutPanel
          range={range}
          lengthSec={lengthSec}
          title={title}
          onTitle={setTitle}
          category={category}
          onCategory={setCategory}
          visibility={visibility}
          onVisibility={setVisibility}
          busy={detecting}
          local={local !== undefined}
          onCut={() => {
            actions.pause();
            setConfirming(true);
          }}
          onDelete={() => setDeleting(true)}
        />
      </div>
      {local ? (
        <ConfirmLocalCutDialog
          id={local.id}
          open={confirming}
          onOpenChange={setConfirming}
          edit={{ ...range, title: title.trim(), category }}
        />
      ) : (
        <ConfirmCutDialog
          clipId={original.clipId}
          open={confirming}
          onOpenChange={setConfirming}
          edit={{ ...range, title: title.trim(), category, visibility }}
        />
      )}
      <DeleteCutDialog
        cut={deletingCut}
        local={local !== undefined}
        onClose={() => setDeletingCut(null)}
      />
      {local ? (
        <DeleteLocalOriginalDialog
          id={local.id}
          open={deleting}
          onOpenChange={setDeleting}
          onDeleted={() => navigate(routes.originals, { replace: true })}
        />
      ) : (
        <DeleteOriginalDialog
          clipId={original.clipId}
          aiCutCount={original.aiCutCount}
          open={deleting}
          onOpenChange={setDeleting}
          onDeleted={() => navigate(routes.originals, { replace: true })}
        />
      )}
    </div>
  );
}

/** The cut's ends and length, what it's called and about, who sees it, and making it. */
function CutPanel({
  range,
  lengthSec,
  title,
  onTitle,
  category,
  onCategory,
  visibility,
  onVisibility,
  busy,
  local,
  onCut,
  onDelete,
}: {
  range: CutRange;
  lengthSec: number;
  title: string;
  onTitle: (title: string) => void;
  category: ClipCategory;
  onCategory: (category: ClipCategory) => void;
  visibility: CutVisibility;
  onVisibility: (visibility: CutVisibility) => void;
  /** Auto detect is looking: the original can't be cut or deleted until it's done. */
  busy: boolean;
  /** A recording on this device: its cut isn't shared, so it has no visibility. */
  local: boolean;
  onCut: () => void;
  onDelete: () => void;
}) {
  const titleId = useId();
  const categoryId = useId();
  const visibilityId = useId();
  return (
    <aside className="flex flex-col gap-4">
      <dl className="grid grid-cols-3 gap-2 rounded-lg border p-3 text-sm tabular-nums">
        <div>
          <dt className="text-xs text-muted-foreground">Start</dt>
          <dd>{formatTimecode(range.startSec)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">End</dt>
          <dd>{formatTimecode(range.endSec)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Length</dt>
          <dd>{formatTimecode(lengthSec)}</dd>
        </div>
      </dl>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={titleId}>Title</Label>
        <Input
          id={titleId}
          value={title}
          maxLength={SEGMENT_LIMITS.maxTitleLength}
          onChange={(event) => onTitle(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={categoryId}>Category</Label>
        <Select
          value={category}
          onValueChange={(value) => {
            const picked = CLIP_CATEGORIES.find((c) => c === value);
            if (picked) onCategory(picked);
          }}
        >
          <SelectTrigger id={categoryId} className="w-full capitalize">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLIP_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c} className="capitalize">
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!local && (
        <div className="flex items-center gap-2">
          <Switch
            id={visibilityId}
            checked={visibility === 'public'}
            onCheckedChange={(checked) =>
              onVisibility(checked ? 'public' : 'private')
            }
          />
          <Label htmlFor={visibilityId} className="text-sm">
            {visibility === 'public'
              ? 'Public: anyone with the link'
              : 'Private: only you'}
          </Label>
        </div>
      )}
      <Button onClick={onCut} disabled={busy || !title.trim()}>
        <ScissorsIcon />
        Make cut
      </Button>
      <Button
        variant="outline"
        className="text-destructive"
        disabled={busy}
        onClick={onDelete}
      >
        <Trash2Icon />
        {local ? 'Delete recording' : 'Delete original'}
      </Button>
    </aside>
  );
}

/**
 * Auto detect: a button to ask AI where the original's moments are (for one the pipeline cut
 * nothing from), how that's going, and what it found, each picking its moment. They're marked on
 * the timeline too.
 */
function AutoDetect({
  original,
  onPick,
}: {
  original: OriginalDetail;
  onPick: (suggestion: Suggestion) => void;
}) {
  const detect = useDetectOriginal(original.clipId);
  const state = original.detect?.state;

  if (state === 'detecting' || original.status === 'detecting') {
    return (
      <div className="flex items-center gap-2 rounded-lg border p-3 text-sm">
        <Spinner />
        <span>
          Finding the moments worth posting… You can leave this page; they show
          up here when it&apos;s done.
        </span>
      </div>
    );
  }

  if (state === 'done' && original.detect) {
    const { suggestions, notFoundReason } = original.detect;
    if (suggestions.length === 0) {
      return (
        <p className="rounded-lg border p-3 text-sm text-muted-foreground">
          Auto detect found nothing worth posting
          {notFoundReason ? `: ${notFoundReason}` : '.'}
        </p>
      );
    }
    return (
      <div className="flex flex-col gap-2 rounded-lg border p-3">
        <p className="text-sm text-muted-foreground">
          {suggestions.length === 1
            ? 'Auto detect suggests a moment.'
            : `Auto detect suggests ${suggestions.length} moments.`}{' '}
          Pick one to set the cut to it; nothing is cut until you make it.
        </p>
        <ul className="flex flex-col gap-1">
          {suggestions.map((suggestion, index) => (
            <li key={`${suggestion.startSec}-${suggestion.endSec}-${index}`}>
              <button
                type="button"
                className="flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
                title={suggestion.reasoning}
                onMouseDown={keepFocus}
                onClick={() => onPick(suggestion)}
              >
                <span className="text-muted-foreground tabular-nums">
                  {formatTimecode(suggestion.startSec)}–
                  {formatTimecode(suggestion.endSec)}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">
                  {suggestion.title}
                </span>
                <span className="text-xs text-muted-foreground capitalize">
                  {suggestion.category} ·{' '}
                  {Math.round(suggestion.confidence * 100)}%
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (!canAutoDetect(original)) return null;
  const failed = state === 'failed';
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">
        {failed
          ? `Auto detect didn't work: ${original.detect?.error ?? 'something went wrong'}.`
          : 'Not sure where the moment is? AI can suggest where to cut. Nothing is cut until you make the cut.'}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={detect.isPending}
        onMouseDown={keepFocus}
        onClick={() => detect.mutate()}
      >
        {detect.isPending ? <Spinner /> : <SparklesIcon />}
        {failed ? 'Try again' : 'Auto detect'}
      </Button>
      {detect.error && (
        <p className="w-full text-sm text-destructive">
          {detect.error.message}
        </p>
      )}
    </div>
  );
}

/**
 * Asks before making the cut, since the original goes once the cut's up. Once it's asked for, the
 * editor makes way for its progress.
 */
function ConfirmCutDialog({
  clipId,
  open,
  onOpenChange,
  edit,
}: {
  clipId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  edit: Parameters<ReturnType<typeof useEditOriginal>['mutate']>[0];
}) {
  const cut = useEditOriginal(clipId);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (cut.isPending) return;
        if (next) cut.reset();
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Make this cut?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{edit.title}&rdquo;,{' '}
            {formatTimecode(edit.endSec - edit.startSec)} long. Once it&apos;s
            uploaded, the original recording will be deleted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {cut.error && (
          <p className="text-sm text-destructive">{cut.error.message}</p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cut.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={cut.isPending}
            onClick={(event) => {
              event.preventDefault();
              cut.mutate(edit, { onSuccess: () => onOpenChange(false) });
            }}
          >
            {cut.isPending ? <Spinner /> : <ScissorsIcon />}
            Cut and delete original
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Asks before cutting a recording on this device, then cuts it there (in a moment: nothing's
 * encoded) and opens the cut. The recording is kept.
 */
function ConfirmLocalCutDialog({
  id,
  open,
  onOpenChange,
  edit,
}: {
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  edit: LocalEdit;
}) {
  const local = useClipperLocal();
  const { useNavigate } = useClipperUi();
  const navigate = useNavigate();
  const cut = useCutLocalOriginal(id);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (cut.isPending) return;
        if (next) cut.reset();
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Make this cut?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{edit.title}&rdquo;,{' '}
            {formatTimecode(edit.endSec - edit.startSec)} long. It&apos;s saved
            on this device, and the recording stays.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {cut.error && (
          <p className="text-sm text-destructive">{cut.error.message}</p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cut.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={cut.isPending}
            onClick={(event) => {
              event.preventDefault();
              cut.mutate(edit, {
                onSuccess: (made) => {
                  onOpenChange(false);
                  if (local) navigate(local.routes.cut(made.id));
                },
              });
            }}
          >
            {cut.isPending ? <Spinner /> : <ScissorsIcon />}
            Cut
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Shortcuts() {
  const keys: [string[], string][] = [
    [['Space'], 'Play or pause'],
    [['Enter'], 'Play the cut'],
    [['Ctrl/⌘', 'Enter'], 'Play from the start'],
    [['I'], 'Start here'],
    [['O'], 'End here'],
    [['←', '→'], 'A frame (Shift: a second)'],
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {keys.map(([combo, what]) => (
        <li key={what} className="flex items-center gap-1">
          {combo.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
          <span>{what}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Keeps a button from taking focus when it's clicked, so Space and Enter go on acting on the
 * video rather than pressing it again.
 */
function keepFocus(event: React.MouseEvent) {
  event.preventDefault();
}

/**
 * Whether a key pressed with `event.target` focused is the editor's: not when typing in a field,
 * in a menu or dialog, nor Space or Enter on a button or link, which press it.
 */
function editorKeyTarget(event: KeyboardEvent): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return true;
  if (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"], [role="dialog"], [role="alertdialog"]',
    )
  ) {
    return false;
  }
  if (
    (event.key === ' ' || event.key === 'Enter') &&
    target.closest(
      'button, a, [role="switch"], [role="option"], [role="menuitem"]',
    )
  ) {
    return false;
  }
  return true;
}

/**
 * Drives the video: play and pause (and play up to a time, then stop there), seek, volume, where
 * the playhead is, and how long a frame lasts, measured from the frames it shows.
 */
function usePlayer(video: React.RefObject<HTMLVideoElement | null>) {
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  // Shared by every player and kept across pages and reloads (see useVolume).
  const [{ volume, muted }, setStoredVolume] = useVolume();
  const stopAt = useRef<number | null>(null);
  const frame = useRef(DEFAULT_FRAME_SEC);
  // Where the playhead was, to put it back when the video loads again (on a fresh URL).
  const last = useRef(0);

  // While it plays, the playhead follows every frame, and a cut being played stops at its end.
  useEffect(() => {
    const v = video.current;
    if (!v || !playing) return;
    let id = 0;
    const tick = () => {
      if (stopAt.current !== null && v.currentTime >= stopAt.current) {
        v.pause();
        v.currentTime = stopAt.current;
        stopAt.current = null;
      }
      last.current = v.currentTime;
      setCurrentSec(v.currentTime);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [video, playing]);

  // A frame's length is the gap between two frames shown one after the other.
  useEffect(() => {
    const v = video.current;
    if (!v || !playing || !('requestVideoFrameCallback' in v)) return;
    let previous: { mediaTime: number; presentedFrames: number } | null = null;
    let id = 0;
    const onFrame: VideoFrameRequestCallback = (_, meta) => {
      if (previous && meta.presentedFrames === previous.presentedFrames + 1) {
        const gap = meta.mediaTime - previous.mediaTime;
        if (gap >= 1 / 240 && gap <= 1 / 10) frame.current = gap;
      }
      previous = meta;
      id = v.requestVideoFrameCallback(onFrame);
    };
    id = v.requestVideoFrameCallback(onFrame);
    return () => v.cancelVideoFrameCallback(id);
  }, [video, playing]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.volume = volume;
    v.muted = muted;
  }, [video, volume, muted]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onSeeked = () => {
      last.current = v.currentTime;
      setCurrentSec(v.currentTime);
    };
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', onSeeked);
    return () => {
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('seeked', onSeeked);
    };
  }, [video]);

  // They only touch refs and the video, so they stay the same from render to render.
  const actions = useMemo(
    () => ({
      frameSec: () => frame.current,
      /** Plays from `fromSec`, up to `untilSec` if it's given. */
      play: (fromSec: number, untilSec?: number) => {
        const v = video.current;
        if (!v) return;
        stopAt.current = untilSec ?? null;
        v.currentTime = fromSec;
        void v.play().catch(() => undefined);
      },
      pause: () => {
        stopAt.current = null;
        video.current?.pause();
      },
      toggle: () => {
        const v = video.current;
        if (!v) return;
        stopAt.current = null;
        if (v.paused) void v.play().catch(() => undefined);
        else v.pause();
      },
      seek: (toSec: number) => {
        const v = video.current;
        if (!v) return;
        const sec = Math.min(Math.max(toSec, 0), v.duration || toSec);
        v.currentTime = sec;
        last.current = sec;
        setCurrentSec(sec);
      },
      /** Puts the playhead back where it was, after the video loaded again. */
      restore: () => {
        const v = video.current;
        if (v && last.current > 0) v.currentTime = last.current;
      },
      setVolume: (next: number) =>
        setStoredVolume({ volume: next, muted: next === 0 }),
      setMuted: (next: boolean) => {
        const { volume: current } = volumeStore.get();
        // Unmuting at no volume would stay silent, so it comes back at full.
        setStoredVolume({
          volume: !next && current === 0 ? 1 : current,
          muted: next,
        });
      },
    }),
    [video, setStoredVolume],
  );

  return { playing, currentSec, volume, muted, actions };
}
