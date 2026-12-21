import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const VIDEO_SECONDS = 2;
/** Landscape, portrait and square, so the grid's crop and the viewer's fit both get used. */
const PHOTO_SIZES = [
  { width: 1200, height: 900 },
  { width: 900, height: 1200 },
  { width: 1000, height: 1000 },
];
const VIDEO_SIZE = { width: 1280, height: 720 };

type Size = { width: number; height: number };

export type SampleFile = { fileName: string; bytes: Uint8Array };

/**
 * Photos and videos that are all different, since an album takes a file only once. They're ffmpeg's
 * test pattern in colors of their own: a photo shows its number, and a video counts its seconds.
 * Made with the ffmpeg that ffmpeg-worker needs anyway, rather than kept in the repo.
 */
export async function makeSampleMedia(counts: {
  photos: number;
  videos: number;
}): Promise<{ photos: SampleFile[]; videos: SampleFile[] }> {
  const dir = await mkdtemp(join(tmpdir(), 'photos-library-seed-'));
  try {
    await Promise.all([
      ...PHOTO_SIZES.map((size, i) =>
        makePhotos(dir, size, i, PHOTO_SIZES.length, counts.photos),
      ),
      makeVideos(dir, counts.videos),
    ]);
    const files = await Promise.all(
      (await readdir(dir)).sort().map(async (fileName) => ({
        fileName,
        bytes: await readFile(join(dir, fileName)),
      })),
    );
    const photos = files.filter(({ fileName }) => fileName.endsWith('.jpg'));
    const videos = files.filter(({ fileName }) => fileName.endsWith('.mp4'));
    if (photos.length !== counts.photos || videos.length !== counts.videos) {
      throw new Error(
        `ffmpeg made ${photos.length} photos and ${videos.length} videos, not ${counts.photos} and ${counts.videos}`,
      );
    }
    return { photos, videos };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Every `step`th photo from `first`, each named for the number it shows. */
async function makePhotos(
  dir: string,
  size: Size,
  first: number,
  step: number,
  total: number,
): Promise<void> {
  const count = Math.ceil((total - first) / step);
  if (count <= 0) return;
  await ffmpeg([
    // A frame a second, and the pattern shows the second.
    ...['-f', 'lavfi', '-i', `${pattern(size)}:rate=1:duration=${total}`],
    '-vf',
    `select='eq(mod(n,${step}),${first})',${CROP},hue=h='mod(t*47,360)'`,
    ...['-fps_mode', 'passthrough', '-frame_pts', '1', '-q:v', '4'],
    join(dir, 'photo-%03d.jpg'),
  ]);
}

async function makeVideos(dir: string, total: number): Promise<void> {
  if (total === 0) return;
  const seconds = VIDEO_SECONDS;
  await ffmpeg([
    ...['-f', 'lavfi', '-i'],
    `${pattern(VIDEO_SIZE)}:rate=30:duration=${total * seconds}`,
    ...['-vf', `${CROP},hue=h='mod(floor(t/${seconds})*67,360)'`],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'],
    // One long video cut into clips, which can only start on a keyframe.
    ...['-force_key_frames', `expr:gte(t,n_forced*${seconds})`],
    ...['-f', 'segment', '-segment_time', `${seconds}`],
    ...['-segment_time_delta', '0.02'],
    ...['-reset_timestamps', '1'],
    join(dir, 'video-%03d.mp4'),
  ]);
}

/**
 * ffmpeg's test pattern, wide enough that `CROP` leaves `size` of it. Its number is right of the
 * middle, where a square thumbnail would cut it off, so the crop is centered on that instead.
 */
function pattern({ width, height }: Size): string {
  return `testsrc=size=${width * 2.5}x${height}`;
}

const CROP = 'crop=iw*0.4:ih:iw*0.6:0';

async function ffmpeg(args: string[]): Promise<void> {
  // As ffmpeg-worker finds it.
  await run(process.env['FFMPEG_PATH'] || 'ffmpeg', [
    ...['-v', 'error', '-nostdin'],
    ...args,
  ]);
}
