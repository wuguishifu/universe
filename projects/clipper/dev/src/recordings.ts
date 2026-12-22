import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface RecordingSpec {
  game: string;
  durationSec: number;
  /** Said once, starting `spokenAtSec` in, so the cut around it has something to transcribe. */
  line: string;
  spokenAtSec: number;
}

export interface Recording extends RecordingSpec {
  fileName: string;
  bytes: Uint8Array;
  /** A JPEG of its middle frame, as clipper-desktop uploads for the list of originals. */
  thumbnail: Uint8Array;
}

const SIZE = '1280x720';

/**
 * Gameplay stand-ins: ffmpeg's moving test pattern, in a color of its own for each, with `line`
 * spoken by macOS's `say` (or a tone where there's no `say`). Each is different, since a user's
 * clip is found by its checksum.
 */
export async function makeRecordings(
  specs: RecordingSpec[],
): Promise<Recording[]> {
  const dir = await mkdtemp(join(tmpdir(), 'clipper-seed-'));
  try {
    const speech = await canSpeak();
    return await Promise.all(
      specs.map((spec, i) => makeRecording(dir, spec, i, speech)),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function makeRecording(
  dir: string,
  spec: RecordingSpec,
  index: number,
  speech: boolean,
): Promise<Recording> {
  const fileName = `recording-${String(index + 1).padStart(2, '0')}.mp4`;
  const video = join(dir, fileName);
  const thumbnail = join(dir, `${fileName}.jpg`);
  const voice = join(dir, `${fileName}.aiff`);
  const { durationSec, spokenAtSec, line } = spec;

  const delayMs = Math.round(spokenAtSec * 1000);
  let audio: string[];
  if (speech) {
    await run('say', ['-o', voice, line]);
    audio = ['-i', voice];
  } else {
    audio = ['-f', 'lavfi', '-i', `sine=frequency=440:duration=3`];
  }
  await ffmpeg([
    ...['-f', 'lavfi', '-i'],
    `testsrc2=size=${SIZE}:rate=30:duration=${durationSec}`,
    ...audio,
    '-filter_complex',
    [
      `[0:v]hue=h=${(index * 53) % 360}[v]`,
      // the line where it belongs, then quiet until the end; at `say`'s 22.05 kHz, ffmpeg can
      // pad forever without ever reaching the end
      `[1:a]aresample=48000,adelay=${delayMs}:all=1,apad,atrim=0:${durationSec}[a]`,
    ].join(';'),
    ...['-map', '[v]', '-map', '[a]'],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30'],
    ...['-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k'],
    ...['-movflags', '+faststart', '-t', String(durationSec)],
    video,
  ]);
  await ffmpeg([
    ...['-ss', String(durationSec / 2), '-i', video],
    ...['-frames:v', '1', '-q:v', '4'],
    thumbnail,
  ]);
  return {
    ...spec,
    fileName,
    bytes: await readFile(video),
    thumbnail: await readFile(thumbnail),
  };
}

async function canSpeak(): Promise<boolean> {
  try {
    await run('which', ['say']);
    return true;
  } catch {
    return false;
  }
}

/** Making a recording takes a few seconds; one that takes this long is stuck. */
const FFMPEG_TIMEOUT_MS = 120_000;

async function ffmpeg(args: string[]): Promise<void> {
  // As ffmpeg-worker finds it.
  await run(
    process.env['FFMPEG_PATH'] || 'ffmpeg',
    [...['-v', 'error', '-nostdin', '-y'], ...args],
    { timeout: FFMPEG_TIMEOUT_MS, killSignal: 'SIGKILL' },
  );
}
