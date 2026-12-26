import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import {
  createAlbum,
  makeSampleMedia,
  mixIn,
  photosLibraryClient,
  readFixtures,
  type SampleFile,
  uploadToAlbum,
  waitUntilProcessed,
} from '@libs/photos-library-seed';
import type { Convex, SeedContext, Service } from '@libs/stack';
import {
  createAccount,
  type SeedAccount,
  signIn,
} from '@platform/stack-constructs';
import { memoriesRootRouter } from '@projects/memories-contracts';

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
  /** Starts with the files in photos-library-seed's `fixtures`. */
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

type MemoriesClient = JsonifiedClient<
  ContractRouterClient<typeof memoriesRootRouter>
>;

type SeededUser = {
  id: string;
  /** For memories' own routes, such as sharing an album. */
  client: MemoriesClient;
  /** For the photos library's, which seeds upload through. */
  library: ReturnType<typeof photosLibraryClient>;
};

/**
 * Alice and Bob, who can sign in to memories with their passwords, and their albums (`ALBUMS`).
 * Everything is uploaded the way the web app uploads it, so it goes through the real processing.
 */
export function seedMemories(convex: Convex, service: Service) {
  return async ({ log }: SeedContext): Promise<void> => {
    const addUser = async (account: SeedAccount): Promise<SeededUser> => {
      const id = await createAccount(convex, account);
      const token = await signIn(convex, account);
      return {
        id,
        client: createClient(service.url, token),
        library: photosLibraryClient(service.url, token),
      };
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
    const samples = mixIn(media.photos, media.videos, VIDEO_EVERY);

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

  const albumId = await createAlbum(owner.library, album.title);
  if (album.shared) {
    await owner.client.albums.addMember({
      params: { albumId, userId: other.id },
    });
  }

  const from = Date.parse(album.from);
  const uploads = files.map((file, i) => ({
    file,
    takenAt: from + i * ITEM_INTERVAL_MS,
    uploader: album.shared && i % 3 === 2 ? other : owner,
  }));
  // Only whoever uploaded a file can ask how it's going, so each uploader waits for their own.
  await Promise.all(
    [owner, other].map(async (user) => {
      const own = uploads.filter(({ uploader }) => uploader === user);
      if (own.length === 0) return;
      const ids = await uploadToAlbum(user.library, albumId, own);
      await waitUntilProcessed(user.library, ids);
    }),
  );
}

function createClient(baseUrl: string, token: string): MemoriesClient {
  return createORPCClient(
    new OpenAPILink(memoriesRootRouter, {
      url: baseUrl,
      headers: { authorization: `Bearer ${token}` },
    }),
  );
}
