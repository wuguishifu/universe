import { convertFileSrc } from '@tauri-apps/api/core';
import { Mic } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Progress,
  Spinner,
} from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import {
  commands,
  type VoiceTake,
  type VoiceTest as VoiceTestResult,
} from '../../tauri/lib/commands';
import {
  selectSettings,
  setVoiceIsolation,
  VOICE_ISOLATION_STRENGTHS,
} from '../store/settings-slice';

/** How long the test records. Mirrors `SECONDS` in src-tauri/src/voice_test.rs. */
const VOICE_TEST_SECONDS = 15;

type Phase =
  | { kind: 'idle' }
  | { kind: 'recording'; startedAt: number }
  | { kind: 'cleaning' }
  | { kind: 'done'; test: VoiceTestResult }
  | { kind: 'failed'; error: string };

function takeLabel(take: VoiceTake) {
  if (take.strengthDb === null) return 'Original';
  const strength = VOICE_ISOLATION_STRENGTHS.find(
    (s) => s.db === take.strengthDb,
  );
  return `${strength?.label ?? 'Fixed'} (${take.strengthDb} dB)`;
}

/** Seconds left of the recording, ticking down. */
function useSecondsLeft(startedAt: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [startedAt]);
  if (startedAt === null) return VOICE_TEST_SECONDS;
  return Math.max(0, VOICE_TEST_SECONDS - (now - startedAt) / 1000);
}

/**
 * Records a few seconds from the chosen microphone and plays it back at every voice isolation
 * strength, so one can be picked by ear. Picking one sets it.
 */
export function VoiceTest() {
  const dispatch = useAppDispatch();
  const { audio } = useAppSelector(selectSettings);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const players = useRef(new Map<string, HTMLAudioElement>());
  const secondsLeft = useSecondsLeft(
    phase.kind === 'recording' ? phase.startedAt : null,
  );

  // The recording ends on its own; then it's cleaned at every strength.
  useEffect(() => {
    if (phase.kind === 'recording' && secondsLeft === 0) {
      setPhase({ kind: 'cleaning' });
    }
  }, [phase.kind, secondsLeft]);

  const start = () => {
    setPhase({ kind: 'recording', startedAt: Date.now() });
    commands.testVoice().then(
      (test) => setPhase({ kind: 'done', test }),
      (error: unknown) => setPhase({ kind: 'failed', error: String(error) }),
    );
  };

  // One take plays at a time.
  const playing = (path: string) => {
    for (const [other, player] of players.current) {
      if (other !== path) player.pause();
    }
  };

  const busy = phase.kind === 'recording' || phase.kind === 'cleaning';
  const chosen = (take: VoiceTake) =>
    take.strengthDb === null
      ? audio.voiceIsolation === 'off'
      : audio.voiceIsolation === 'fixed' &&
        audio.voiceIsolationDb === take.strengthDb;

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">Test your mic</span>
          <p className="text-muted-foreground text-sm">
            Records {VOICE_TEST_SECONDS} seconds from the microphone chosen
            below, then plays it back at each strength so you can pick by ear.
            Talk as you would while playing, with your usual background noise.
          </p>
        </div>
        <Button variant="outline" disabled={busy} onClick={start}>
          <Mic aria-hidden />
          {phase.kind === 'done' || phase.kind === 'failed'
            ? 'Record again'
            : 'Record'}
        </Button>
      </div>

      {phase.kind === 'recording' && (
        <div className="flex items-center gap-3 text-sm">
          <Progress
            className="flex-1"
            value={(1 - secondsLeft / VOICE_TEST_SECONDS) * 100}
          />
          <span className="text-muted-foreground w-36 text-right tabular-nums">
            Recording, {Math.ceil(secondsLeft)}s left
          </span>
        </div>
      )}

      {phase.kind === 'cleaning' && (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Spinner />
          Cleaning it at each strength…
        </div>
      )}

      {phase.kind === 'failed' && (
        <Alert variant="destructive">
          <AlertDescription>{phase.error}</AlertDescription>
        </Alert>
      )}

      {phase.kind === 'done' && (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground text-sm">
            {phase.test.snrDb === null
              ? 'Automatic would use the gentlest strength: there was too little to measure.'
              : `Your voice was ${Math.round(phase.test.snrDb)} dB over the background noise, so Automatic would use ${Math.round(phase.test.autoDb)} dB.`}
          </p>
          <ul className="divide-y rounded-md border">
            {phase.test.takes.map((take) => (
              <li key={take.path} className="flex items-center gap-3 px-3 py-2">
                <span className="w-32 shrink-0 text-sm">{takeLabel(take)}</span>
                <audio
                  ref={(player) => {
                    if (player) players.current.set(take.path, player);
                    else players.current.delete(take.path);
                  }}
                  className="h-8 min-w-0 flex-1"
                  controls
                  preload="auto"
                  src={convertFileSrc(take.path)}
                  onPlay={() => playing(take.path)}
                />
                {chosen(take) ? (
                  <Badge variant="secondary" className="w-20 justify-center">
                    In use
                  </Badge>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-20"
                    onClick={() =>
                      dispatch(
                        setVoiceIsolation(
                          take.strengthDb === null
                            ? 'off'
                            : { db: take.strengthDb },
                        ),
                      )
                    }
                  >
                    {take.strengthDb === null ? 'Turn off' : 'Use'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {audio.voiceIsolation !== 'auto' && (
            <Button
              variant="link"
              size="sm"
              className="self-start px-0"
              onClick={() => dispatch(setVoiceIsolation('auto'))}
            >
              Use Automatic instead
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
