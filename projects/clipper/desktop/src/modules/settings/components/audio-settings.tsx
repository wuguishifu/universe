import { RefreshCw } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useId, useState } from 'react';

import {
  Button,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@libs/web-ui';

import { LevelMeter } from '../../capture/components/level-meter';
import { TrackStateNote } from '../../capture/components/track-list';
import { useLevels } from '../../capture/hooks/use-levels';
import { selectCapture } from '../../capture/store/capture-slice';
import { useAppDispatch, useAppSelector } from '../../store';
import {
  type CaptureStatus,
  commands,
  type InputDevice,
} from '../../tauri/lib/commands';
import {
  selectSettings,
  setAudioTrack,
  setMicrophoneDevice,
  setNormalizeVolume,
  setVoiceIsolation,
  VOICE_ISOLATION_STRENGTHS,
} from '../store/settings-slice';

import { VoiceTest } from './voice-test';

/** The option for Windows' default device. Not '': Radix's Select doesn't allow empty values. */
const WINDOWS_DEFAULT = 'windows-default';

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      <div className="bg-card divide-y rounded-lg border">{children}</div>
    </section>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-4 p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {title}
        </label>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function MicrophonePicker({ status }: { status: CaptureStatus | undefined }) {
  const dispatch = useAppDispatch();
  const { audio } = useAppSelector(selectSettings);
  const levels = useLevels();
  const id = useId();

  const [devices, setDevices] = useState<InputDevice[]>([]);
  const refresh = useCallback(() => {
    commands.listMicrophones().then(setDevices, () => setDevices([]));
  }, []);
  useEffect(refresh, [refresh]);

  const windowsDefault = devices.find((d) => d.isDefault);
  const chosenMissing =
    audio.microphoneDevice !== null &&
    !devices.some((d) => d.id === audio.microphoneDevice);
  // The microphone's track, if it's being recorded right now.
  const micIndex =
    status?.tracks.findIndex((t) => t.kind === 'microphone') ?? -1;

  return (
    <div className="flex flex-col gap-3 p-4">
      <label htmlFor={id} className="text-sm font-medium">
        Microphone
      </label>
      <div className="flex items-center gap-2">
        <Select
          value={audio.microphoneDevice ?? WINDOWS_DEFAULT}
          // Devices come and go: list them afresh each time it opens.
          onOpenChange={(open) => open && refresh()}
          onValueChange={(value) => {
            // Picking the chosen device again changes nothing. (It may be unplugged, so not in
            // `devices`; looking it up would make it Windows' default instead.)
            if (value === audio.microphoneDevice) return;
            const device = devices.find((d) => d.id === value);
            dispatch(
              setMicrophoneDevice(
                device ? { id: device.id, name: device.name } : null,
              ),
            );
          }}
        >
          <SelectTrigger id={id} className="min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={WINDOWS_DEFAULT}>
                Windows default
                {windowsDefault ? ` (${windowsDefault.name})` : ''}
              </SelectItem>
              {devices.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
              {chosenMissing && audio.microphoneDevice && (
                <SelectItem value={audio.microphoneDevice}>
                  {audio.microphoneDeviceName ?? 'Chosen microphone'} (not
                  connected)
                </SelectItem>
              )}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="icon-lg"
          aria-label="Refresh microphones"
          title="Refresh microphones"
          onClick={refresh}
        >
          <RefreshCw aria-hidden />
        </Button>
      </div>
      {micIndex >= 0 ? (
        <div className="flex items-center gap-3 text-sm">
          <span className="text-muted-foreground">Level</span>
          <LevelMeter
            peak={levels[micIndex]}
            label="Microphone"
            className="w-40"
          />
          <TrackStateNote state={status?.trackStates[micIndex]} />
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          {audio.microphone
            ? 'Its level shows here while Clipper is recording.'
            : 'Switch on microphone audio above to record it and to see its level here.'}
        </p>
      )}
    </div>
  );
}

/** How hard the microphone's noise is taken out: off, automatic, or a fixed strength. */
function VoiceIsolationPicker() {
  const dispatch = useAppDispatch();
  const { audio } = useAppSelector(selectSettings);
  const id = useId();
  const value =
    audio.voiceIsolation === 'fixed'
      ? String(audio.voiceIsolationDb)
      : audio.voiceIsolation;

  return (
    <div className="flex items-start gap-4 p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Strength
        </label>
        <p className="text-muted-foreground text-sm">
          Stronger takes out more noise, but more of your voice with it.
          Automatic goes stronger the noisier your mic is.
        </p>
      </div>
      <Select
        value={value}
        onValueChange={(choice) =>
          dispatch(
            setVoiceIsolation(
              choice === 'off' || choice === 'auto'
                ? choice
                : { db: Number(choice) },
            ),
          )
        }
      >
        <SelectTrigger id={id} className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="off">Off</SelectItem>
            <SelectItem value="auto">Automatic</SelectItem>
            {VOICE_ISOLATION_STRENGTHS.map(({ db, label }) => (
              <SelectItem key={db} value={String(db)}>
                {label} ({db} dB)
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

/** The Audio settings page: which tracks are recorded, and from which microphone. */
export function AudioSettings() {
  const { status } = useAppSelector(selectCapture);
  const dispatch = useAppDispatch();
  const { audio } = useAppSelector(selectSettings);
  const toggle = (track: 'game' | 'discord' | 'microphone') => (on: boolean) =>
    dispatch(setAudioTrack({ track, on }));

  return (
    <>
      <header>
        <h1 className="text-xl font-semibold">Audio</h1>
      </header>

      <Section
        title="Audio input sources"
        description={
          <>
            Each input source is saved to a separate track on the clip.
            Additionally, a mixed audio track is also saved. Recording the whole
            screen records desktop audio and microphone audio only. Changing
            these restarts the replay buffer.
          </>
        }
      >
        <ToggleRow
          title="Game audio"
          description="The app you're recording."
          checked={audio.game}
          onChange={toggle('game')}
        />
        <ToggleRow
          title="Discord audio"
          description="Voice chat, separate from the game."
          checked={audio.discord}
          onChange={toggle('discord')}
        />
        <ToggleRow
          title="Microphone audio"
          description="Your microphone. You can configure this below."
          checked={audio.microphone}
          onChange={toggle('microphone')}
        />
      </Section>

      <Section
        title="Mixed track"
        description="Every clip has a track with all its audio sources mixed together."
      >
        <ToggleRow
          title="Normalize volume"
          description="Balances the sources before mixing so a loud game doesn't drown out your mic, with your voice kept just on top. Only the mixed track changes: the separate tracks stay as recorded, and clips are the same size."
          checked={audio.normalizeVolume}
          onChange={(on) => dispatch(setNormalizeVolume(on))}
        />
      </Section>

      <Section
        title="Voice isolation"
        description="Takes background noise like hiss, fans and keyboard out of your mic before mixing, so turning a quiet mic up doesn't turn its noise up too. Only the mixed track changes: your mic's own track stays as recorded."
      >
        <VoiceIsolationPicker />
        <VoiceTest />
      </Section>

      <Section
        title="Microphone"
        description="Clipper always records the microphone chosen here. If it isn't connected, its track is silent until it is."
      >
        <MicrophonePicker status={status} />
      </Section>
    </>
  );
}
