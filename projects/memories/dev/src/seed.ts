import { Crc64Nvme } from '@aws-sdk/checksums/crc';
import { initClient } from '@ts-rest/core';

import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import type { Convex, SeedContext, Service } from '@libs/stack';
import {
  createAccount,
  type SeedAccount,
  signIn,
} from '@platform/stack-constructs';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { makeSampleMedia, type SampleFile } from './sample-media';

export const ALICE: SeedAccount = {
  email: 'alice@example.com',
  password: 'alice-password',
  displayName: 'Alice',
  apps: ['memories'],
};

export const BOB: SeedAccount = {
  email: 'bob@example.com',
  password: 'bob-password',
  displayName: 'Bob',
  apps: ['memories'],
};

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
const UPLOAD_TIMEOUT_MS = 300_000;
const UPLOADS_AT_ONCE = 8;
/** One in this many items is a video. */
const VIDEO_EVERY = 8;

type SeedUser = 'alice' | 'bob';

type AlbumSeed = {
  title: string;
  /** How many items it has. A page of an album's grid is 60 (`ALBUM_PAGE_SIZE`). */
  items: number;
  owner: SeedUser;
  /** Whether the other one is a member, who uploads every third item. */
  shared: boolean;
  /** When its first item was taken: the rest follow, three hours apart. */
  from: string;
  /** Starts with the files in `fixtures`. */
  fixtures?: boolean;
};

/** One and two pages long, shared and not, and owned by each of them. */
const ALBUMS: AlbumSeed[] = [
  {
    title: 'Test patterns',
    items: 10,
    owner: 'alice',
    shared: true,
    from: '2025-03-01T09:00:00Z',
    fixtures: true,
  },
  {
    title: 'Weekend trip',
    items: 20,
    owner: 'alice',
    shared: false,
    from: '2025-05-10T09:00:00Z',
  },
  {
    title: 'Birthday party',
    items: 40,
    owner: 'bob',
    shared: true,
    from: '2025-06-21T09:00:00Z',
  },
  {
    title: 'Summer holiday',
    items: 75,
    owner: 'alice',
    shared: true,
    from: '2025-08-02T09:00:00Z',
  },
  {
    title: 'Road trip',
    items: 100,
    owner: 'bob',
    shared: true,
    from: '2025-10-04T09:00:00Z',
  },
];

const ITEM_INTERVAL_MS = 3 * 60 * 60 * 1000;

type Client = ReturnType<typeof createClient>;
type SeededUser = { id: string; client: Client };

/**
 * Alice and Bob, who can sign in to memories with their passwords, and their albums (`ALBUMS`).
 * Everything is uploaded the way the web app uploads it, so it goes through the real processing.
 */
export function seedMemories(convex: Convex, service: Service) {
  return async ({ log }: SeedContext): Promise<void> => {
    const addUser = async (account: SeedAccount): Promise<SeededUser> => {
      const id = await createAccount(convex, account);
      const token = await signIn(convex, account);
      return { id, client: createClient(service.url, token) };
    };
    const users: Record<SeedUser, SeededUser> = {
      alice: await addUser(ALICE),
      bob: await addUser(BOB),
    };
    log(`accounts: ${ALICE.email}, ${BOB.email}`);

    const fixtures = await readFixtures();
    const total = ALBUMS.reduce((sum, album) => sum + album.items, 0);
    const videos = Math.floor(total / VIDEO_EVERY);
    const media = await makeSampleMedia({ photos: total - videos, videos });
    // No file is in two albums: an album refuses one it already has.
    const samples = mixIn(media.photos, media.videos);

    // One at a time, so they're listed in this order.
    for (const album of ALBUMS) {
      const own = album.fixtures ? fixtures : [];
      const files = [...own, ...samples.splice(0, album.items - own.length)];
      await seedAlbum(album, files, users);
      log(`"${album.title}": ${describeAlbum(album)}`);
    }
  };
}

function describeAlbum({ items, owner, shared }: AlbumSeed): string {
  const other = owner === 'alice' ? 'bob' : 'alice';
  return `${items} items, ${owner}'s${shared ? `, shared with ${other}` : ''}`;
}

/** Makes an album and its items, and waits until they're all listed. */
async function seedAlbum(
  album: AlbumSeed,
  files: SampleFile[],
  users: Record<SeedUser, SeededUser>,
): Promise<void> {
  const owner = users[album.owner];
  const other = users[album.owner === 'alice' ? 'bob' : 'alice'];

  const created = await owner.client.albums.create({
    body: { title: album.title },
  });
  if (created.status !== 201) {
    throw requestError(`create "${album.title}"`, created);
  }
  const albumId = created.body.id;
  if (album.shared) {
    const added = await owner.client.albums.addMember({
      params: { albumId, userId: other.id },
    });
    if (added.status !== 200) {
      throw requestError(`share "${album.title}"`, added);
    }
  }

  const from = Date.parse(album.from);
  const uploads = files.map((file, i) => ({
    file,
    takenAt: from + i * ITEM_INTERVAL_MS,
    uploader: album.shared && i % 3 === 2 ? other : owner,
  }));
  const uploadIds = new Map<SeededUser, string[]>();
  for (let i = 0; i < uploads.length; i += UPLOADS_AT_ONCE) {
    await Promise.all(
      uploads
        .slice(i, i + UPLOADS_AT_ONCE)
        .map(async ({ file, takenAt, uploader }) => {
          const id = await upload(uploader.client, albumId, file, takenAt);
          uploadIds.set(uploader, [...(uploadIds.get(uploader) ?? []), id]);
        }),
    );
  }
  // Only whoever uploaded a file can ask how it's going.
  await Promise.all(
    [...uploadIds].map(([{ client }, ids]) => waitUntilReady(client, ids)),
  );
}

/** Sends a file as the web app does, and returns its upload's ID. */
async function upload(
  client: Client,
  albumId: string,
  { fileName, bytes }: SampleFile,
  takenAt: number,
): Promise<string> {
  const started = await client.uploads.start({
    body: {
      albumId,
      fileName,
      sizeBytes: bytes.length,
      // None of the files say when they were taken, so this is what they're dated by.
      lastModified: takenAt,
      checksumCrc64nvme: await crc64nvme(bytes),
    },
  });
  if (started.status !== 201) throw requestError(`start ${fileName}`, started);
  const { uploadId, ...target } = started.body;
  if (target.mode !== 'single') {
    throw new Error(`${fileName} would need a ${target.mode} upload`);
  }
  const put = await fetch(target.url, {
    method: 'PUT',
    headers: target.headers,
    body: new Uint8Array(bytes),
  });
  if (!put.ok) {
    throw new Error(`PUT ${fileName}: ${put.status} ${await put.text()}`);
  }
  const completed = await client.uploads.complete({ params: { uploadId } });
  if (completed.status !== 204) {
    throw requestError(`complete ${fileName}`, completed);
  }
  return uploadId;
}

/** Waits for the processing, so the albums are complete once the stack says it's up. */
async function waitUntilReady(
  client: Client,
  uploadIds: string[],
): Promise<void> {
  const deadline = Date.now() + UPLOAD_TIMEOUT_MS;
  for (;;) {
    const statuses = await client.uploads.statuses({ body: { uploadIds } });
    if (statuses.status !== 200) throw requestError('get statuses', statuses);
    const failed = statuses.body.flatMap((s) =>
      s.state === 'failed' ? [s.error] : [],
    );
    if (failed.length > 0) {
      throw new Error(`uploads failed: ${failed.join('; ')}`);
    }
    if (statuses.body.every((s) => s.state === 'ready')) return;
    if (Date.now() > deadline) {
      throw new Error("an album's uploads weren't processed in time");
    }
    await sleep(1000);
  }
}

/** The photos, with a video as every `VIDEO_EVERY`th item. */
function mixIn(photos: SampleFile[], videos: SampleFile[]): SampleFile[] {
  const perVideo = VIDEO_EVERY - 1;
  return [
    ...videos.flatMap((video, i) => [
      ...photos.slice(i * perVideo, (i + 1) * perVideo),
      video,
    ]),
    ...photos.slice(videos.length * perVideo),
  ];
}

async function readFixtures(): Promise<SampleFile[]> {
  return await Promise.all(
    (await readdir(FIXTURES)).sort().map(async (fileName) => ({
      fileName,
      bytes: await readFile(`${FIXTURES}${fileName}`),
    })),
  );
}

function createClient(baseUrl: string, token: string) {
  return initClient(memoriesRootRouter, {
    baseUrl,
    baseHeaders: { authorization: `Bearer ${token}` },
  });
}

/** base64 of the CRC64NVME, as the upload routes take it. */
async function crc64nvme(bytes: Uint8Array): Promise<string> {
  const checksum = new Crc64Nvme();
  checksum.update(bytes);
  return Buffer.from(await checksum.digest()).toString('base64');
}

function requestError(
  action: string,
  response: { status: number; body: unknown },
): Error {
  return new Error(
    `couldn't ${action}: ${response.status} ${JSON.stringify(response.body)}`,
  );
}
