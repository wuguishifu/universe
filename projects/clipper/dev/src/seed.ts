import { Crc64Nvme } from '@aws-sdk/checksums/crc';
import { initClient } from '@ts-rest/core';

import { setTimeout as sleep } from 'node:timers/promises';

import type { Convex, External, SeedContext, Service } from '@libs/stack';
import {
  createAccount,
  type SeedAccount,
  signIn,
} from '@platform/stack-constructs';
import {
  type ClipCategory,
  clipperRootRouter,
  type CutVisibility,
} from '@projects/clipper-contracts';

import {
  makeRecordings,
  type Recording,
  type RecordingSpec,
} from './recordings';

export const ALICE: SeedAccount = {
  email: 'alice@example.com',
  password: 'alice-password',
  displayName: 'Alice',
  apps: ['clipper'],
};

export const BOB: SeedAccount = {
  email: 'bob@example.com',
  password: 'bob-password',
  displayName: 'Bob',
  apps: ['clipper'],
};

const WAIT_TIMEOUT_MS = 600_000;
/** Where a clip's pipeline ends well: finding nothing in a test pattern is fine. */
const DONE_STAGES = ['ready', 'nothing_found'];
/** Where it ends because something broke, such as a bad Gemini key. */
const FAILED_STAGES = ['failed', 'cancelled'];

interface RecordingSeed extends RecordingSpec {
  /** Cut by hand around its line; left out, it stays in the originals to cut. */
  cut?: { title: string; category: ClipCategory; visibility: CutVisibility };
}

/** Each one's last recording stays uncut, for the editor. */
const RECORDINGS: Record<'alice' | 'bob', RecordingSeed[]> = {
  alice: [
    {
      game: 'VALORANT',
      durationSec: 40,
      spokenAtSec: 14,
      line: 'No way, three headshots in a row.',
      cut: { title: 'Three in a row', category: 'skill', visibility: 'public' },
    },
    {
      game: 'Rocket League',
      durationSec: 30,
      spokenAtSec: 10,
      line: 'That was the best save of the whole match.',
      cut: { title: 'The save', category: 'clutch', visibility: 'private' },
    },
    {
      game: 'Minecraft',
      durationSec: 50,
      spokenAtSec: 20,
      line: 'Who left a creeper in my house?',
      cut: { title: 'Creeper', category: 'funny', visibility: 'public' },
    },
    {
      game: 'VALORANT',
      durationSec: 35,
      spokenAtSec: 12,
      line: 'Watch out, he is flanking from the left.',
    },
  ],
  bob: [
    {
      game: 'Rocket League',
      durationSec: 30,
      spokenAtSec: 9,
      line: 'I completely whiffed that, I missed the ball entirely.',
      cut: { title: 'Whiff', category: 'fail', visibility: 'public' },
    },
    {
      game: 'Minecraft',
      durationSec: 45,
      spokenAtSec: 16,
      line: 'Everything is on fire and the sheep are escaping.',
      cut: { title: 'Sheep escape', category: 'chaos', visibility: 'private' },
    },
    {
      game: 'Minecraft',
      durationSec: 30,
      spokenAtSec: 10,
      line: 'Found diamonds, finally.',
    },
  ],
};

type Client = ReturnType<typeof createClient>;

/**
 * Alice and Bob, who can sign in to clipper with their passwords, and their recordings
 * (`RECORDINGS`), uploaded as clipper-desktop uploads them. Most are cut by hand, so their cuts are
 * in the library, transcribed and embedded for search. With a Gemini key, Alice's go through the
 * pipeline instead, and the AI cuts them.
 */
export function seedClipper(
  convex: Convex,
  service: Service,
  gemini: External<'GEMINI_API_KEY'>,
) {
  return async ({ log }: SeedContext): Promise<void> => {
    const signUp = async (account: SeedAccount) => {
      await createAccount(convex, account);
      return createClient(service.url, await signIn(convex, account));
    };
    const alice = await signUp(ALICE);
    const bob = await signUp(BOB);
    log(`accounts: ${ALICE.email}, ${BOB.email}`);

    // AI clips are off by default; recorders upload once uploads are on
    await updateSettings(alice, { uploads: true, aiClips: gemini.provided });
    await updateSettings(bob, { uploads: true });

    const [aliceRecordings, bobRecordings] = await Promise.all([
      makeRecordings(RECORDINGS.alice),
      makeRecordings(RECORDINGS.bob),
    ]);
    await Promise.all([
      seedUser(alice, RECORDINGS.alice, aliceRecordings, gemini.provided),
      seedUser(bob, RECORDINGS.bob, bobRecordings, false),
    ]);
    log(
      gemini.provided
        ? `alice: ${aliceRecordings.length} recordings through the pipeline`
        : `alice: ${aliceRecordings.length} recordings, ${describeCuts(RECORDINGS.alice)}`,
    );
    log(
      `bob: ${bobRecordings.length} recordings, ${describeCuts(RECORDINGS.bob)}`,
    );

    const indexed = await Promise.all([
      waitUntilIndexed(alice),
      waitUntilIndexed(bob),
    ]);
    log(
      `${indexed.reduce((sum, count) => sum + count, 0)} cuts transcribed and embedded`,
    );
  };
}

function describeCuts(seeds: RecordingSeed[]): string {
  const cut = seeds.filter((seed) => seed.cut).length;
  return `${cut} cut by hand, ${seeds.length - cut} left to cut`;
}

async function seedUser(
  client: Client,
  seeds: RecordingSeed[],
  recordings: Recording[],
  aiClips: boolean,
): Promise<void> {
  // One at a time, as a recorder sends them, so they're listed in this order.
  const clipIds: string[] = [];
  for (const [i, recording] of recordings.entries()) {
    clipIds.push(await upload(client, recording, recordings.length - 1 - i));
  }
  await Promise.all(
    clipIds.map(async (clipId, i) => {
      const seed = seeds[i];
      if (!seed) return;
      if (aiClips) return await waitForPipeline(client, clipId);
      if (seed.cut) await cutByHand(client, clipId, seed, seed.cut);
    }),
  );
}

/** Uploads a recording as clipper-desktop does, sends it to `process`, and returns its clip's ID. */
async function upload(
  client: Client,
  recording: Recording,
  /** How many recordings came after it: they're an hour apart, the latest just now. */
  hoursAgo: number,
): Promise<string> {
  const { fileName, bytes, durationSec, game } = recording;
  const created = await client.clips.create({
    body: {
      checksumCrc64nvme: await crc64nvme(bytes),
      sizeBytes: bytes.length,
      durationSec,
      originalPath: `C:\\Recordings\\${fileName}`,
      game,
      recordedAt: localDateTime(Date.now() - hoursAgo * 60 * 60 * 1000),
    },
  });
  if (created.status !== 200) throw requestError(`create ${fileName}`, created);
  const { clipId, partBytes, partCount } = created.body;

  const thumbnail = await client.clips.signThumbnail({
    params: { clipId },
    body: { sizeBytes: recording.thumbnail.length },
  });
  if (thumbnail.status !== 200) {
    throw requestError(`sign ${fileName}'s thumbnail`, thumbnail);
  }
  await put(thumbnail.body, recording.thumbnail, `${fileName}'s thumbnail`);

  const parts = Array.from({ length: partCount }, (_, i) =>
    bytes.subarray(i * partBytes, (i + 1) * partBytes),
  );
  const signed = await client.clips.signParts({
    params: { clipId },
    body: {
      parts: await Promise.all(
        parts.map(async (part, i) => ({
          partNumber: i + 1,
          checksumCrc64nvme: await crc64nvme(part),
        })),
      ),
    },
  });
  if (signed.status !== 200) throw requestError(`sign ${fileName}`, signed);
  for (const { partNumber, ...target } of signed.body.parts) {
    const part = parts[partNumber - 1];
    if (!part) throw new Error(`${fileName} has no part ${partNumber}`);
    await put(target, part, `${fileName} part ${partNumber}`);
  }

  const completed = await client.clips.complete({ params: { clipId } });
  if (completed.status !== 200) {
    throw requestError(`complete ${fileName}`, completed);
  }
  const processed = await client.clips.process({ params: { clipId } });
  if (processed.status !== 200 && processed.status !== 202) {
    throw requestError(`process ${fileName}`, processed);
  }
  return clipId;
}

/** Cuts it around its line, as the editor does, and waits until the cut is in the library. */
async function cutByHand(
  client: Client,
  clipId: string,
  { spokenAtSec, durationSec }: RecordingSpec,
  cut: NonNullable<RecordingSeed['cut']>,
): Promise<void> {
  const edited = await client.originals.edit({
    params: { clipId },
    body: {
      startSec: Math.max(0, spokenAtSec - 4),
      endSec: Math.min(durationSec, spokenAtSec + 8),
      ...cut,
    },
  });
  if (edited.status !== 202) throw requestError(`cut ${cut.title}`, edited);
  await waitFor(`"${cut.title}" to be cut`, async () => {
    const original = await client.originals.get({ params: { clipId } });
    if (original.status !== 200) {
      throw requestError(`get ${cut.title}`, original);
    }
    const { edit } = original.body;
    if (edit?.state === 'failed') {
      throw new Error(`cutting "${cut.title}" failed: ${edit.error}`);
    }
    return edit?.state === 'done';
  });
}

async function waitForPipeline(client: Client, clipId: string): Promise<void> {
  await waitFor(`clip ${clipId} to go through the pipeline`, async () => {
    const clip = await client.clips.get({ params: { clipId } });
    if (clip.status !== 200) throw requestError(`get ${clipId}`, clip);
    const { stage = '', error } = clip.body.pipeline ?? {};
    if (FAILED_STAGES.includes(stage)) {
      throw new Error(
        `clip ${clipId}'s pipeline ended ${stage}: ${error ?? ''}`,
      );
    }
    return DONE_STAGES.includes(stage);
  });
}

/**
 * Waits until every cut in the library is transcribed and embedded, so search finds them, and
 * returns how many there are: none, when the pipeline found nothing to cut.
 */
async function waitUntilIndexed(client: Client): Promise<number> {
  let count = 0;
  await waitFor('the cuts to be indexed', async () => {
    const library = await client.library.page({ query: {} });
    if (library.status !== 200) throw requestError('list cuts', library);
    const failed = library.body.cuts.filter((cut) => cut.index === 'failed');
    if (failed.length > 0) {
      throw new Error(
        `indexing failed for ${failed.map((cut) => cut.title).join(', ')}`,
      );
    }
    count = library.body.cuts.length;
    return library.body.cuts.every((cut) => cut.index === 'ready');
  });
  return count;
}

async function updateSettings(
  client: Client,
  body: { uploads?: boolean; aiClips?: boolean },
): Promise<void> {
  const updated = await client.settings.update({ body });
  if (updated.status !== 200) throw requestError('change settings', updated);
}

async function waitFor(
  what: string,
  done: () => Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`gave up waiting for ${what}`);
    await sleep(1000);
  }
}

async function put(
  { url, headers }: { url: string; headers: Record<string, string> },
  body: Uint8Array,
  what: string,
): Promise<void> {
  const response = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(body),
  });
  if (!response.ok) {
    throw new Error(`PUT ${what}: ${response.status} ${await response.text()}`);
  }
}

/** As a recording PC has it: local time, without an offset. */
function localDateTime(ms: number): string {
  const date = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, -1);
}

function createClient(baseUrl: string, token: string) {
  return initClient(clipperRootRouter, {
    baseUrl,
    baseHeaders: { authorization: `Bearer ${token}` },
  });
}

/** base64 of the CRC64NVME, as clipper-service takes it. */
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
