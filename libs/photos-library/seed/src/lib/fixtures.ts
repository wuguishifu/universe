import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { SampleFile } from './sample-media';

const FIXTURES = fileURLToPath(new URL('../../fixtures/', import.meta.url));

/**
 * Real files, unlike the test patterns: photos of different kinds and a short video, in
 * [`fixtures`](../../fixtures).
 */
export async function readFixtures(): Promise<SampleFile[]> {
  return await Promise.all(
    (await readdir(FIXTURES)).sort().map(async (fileName) => ({
      fileName,
      bytes: await readFile(`${FIXTURES}${fileName}`),
    })),
  );
}

/** The photos, with a video as every `videoEvery`th item. */
export function mixIn(
  photos: SampleFile[],
  videos: SampleFile[],
  videoEvery: number,
): SampleFile[] {
  const perVideo = videoEvery - 1;
  return [
    ...videos.flatMap((video, i) => [
      ...photos.slice(i * perVideo, (i + 1) * perVideo),
      video,
    ]),
    ...photos.slice(videos.length * perVideo),
  ];
}
