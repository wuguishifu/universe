import {
  createAlbum,
  makeSampleMedia,
  mixIn,
  type PhotosLibraryClient,
  photosLibraryClient,
  readFixtures,
  uploadToAlbum,
  waitUntilProcessed,
} from '@libs/photos-library-seed';
import type { Convex, SeedContext, Service } from '@libs/stack';
import {
  createAccount,
  type SeedAccount,
  signIn,
} from '@platform/stack-constructs';

export const ALICE: SeedAccount = {
  email: 'alice@example.com',
  password: 'alice-password',
  displayName: 'Alice',
  apps: ['janktm'],
};

export const BOB: SeedAccount = {
  email: 'bob@example.com',
  password: 'bob-password',
  displayName: 'Bob',
  apps: ['janktm'],
};

/** One in this many items is a video. */
const VIDEO_EVERY = 8;
const ITEM_INTERVAL_MS = 3 * 60 * 60 * 1000;

type AlbumSeed = {
  title: string;
  /** How many items it has. A page of an album's grid is 60 (`ALBUM_PAGE_SIZE`). */
  items: number;
  /** When its first item was taken: the rest follow, three hours apart. */
  from: string;
  /** Starts with photos-library-seed's fixtures. */
  fixtures?: boolean;
};

/** One page and two. Every album is everyone's, so Alice and Bob both upload into each. */
const ALBUMS: AlbumSeed[] = [
  {
    title: 'Test patterns',
    items: 10,
    from: '2025-03-01T09:00:00Z',
    fixtures: true,
  },
  { title: 'Game night', items: 40, from: '2025-06-21T18:00:00Z' },
  { title: 'Road trip', items: 100, from: '2025-10-04T09:00:00Z' },
];

/**
 * Alice and Bob, who can sign in to janktm with their passwords, and the albums (`ALBUMS`).
 * Everything is uploaded the way the web app uploads it, so it goes through the real processing.
 */
export function seedJanktm(convex: Convex, service: Service) {
  return async ({ log }: SeedContext): Promise<void> => {
    const signUp = async (account: SeedAccount) => {
      await createAccount(convex, account);
      return photosLibraryClient(service.url, await signIn(convex, account));
    };
    const alice = await signUp(ALICE);
    const bob = await signUp(BOB);
    log(`accounts: ${ALICE.email}, ${BOB.email}`);

    const fixtures = await readFixtures();
    const total = ALBUMS.reduce((sum, album) => sum + album.items, 0);
    const videos = Math.floor(total / VIDEO_EVERY);
    const media = await makeSampleMedia({ photos: total - videos, videos });
    // No file is in two albums: an album refuses one it already has.
    const samples = mixIn(media.photos, media.videos, VIDEO_EVERY);

    // One at a time, so they're listed in this order.
    for (const album of ALBUMS) {
      const own = album.fixtures ? fixtures : [];
      const files = [...own, ...samples.splice(0, album.items - own.length)];
      const albumId = await createAlbum(alice, album.title);
      const from = Date.parse(album.from);
      const uploads = files.map((file, i) => ({
        file,
        takenAt: from + i * ITEM_INTERVAL_MS,
        // every third one is Bob's
        uploader: i % 3 === 2 ? bob : alice,
      }));
      await Promise.all(
        [alice, bob].map((client) =>
          uploadAs(
            client,
            albumId,
            uploads.filter(({ uploader }) => uploader === client),
          ),
        ),
      );
      log(`"${album.title}": ${album.items} items`);
    }
  };
}

/** Only whoever uploaded a file can ask how it's going, so each uploader waits for their own. */
async function uploadAs(
  client: PhotosLibraryClient,
  albumId: string,
  uploads: Parameters<typeof uploadToAlbum>[2],
): Promise<void> {
  if (uploads.length === 0) return;
  await waitUntilProcessed(
    client,
    await uploadToAlbum(client, albumId, uploads),
  );
}
