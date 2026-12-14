import { Crc64Nvme } from '@aws-sdk/checksums/crc';
import { initClient } from '@ts-rest/core';

import { readdir, readFile, stat } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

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

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
const UPLOAD_TIMEOUT_MS = 120_000;

/**
 * Alice and Bob, who can sign in to memories with their passwords. Alice has an album of the
 * fixtures, uploaded the way the web app uploads them (so they go through the real processing),
 * and shared with Bob.
 */
export function seedMemories(convex: Convex, service: Service) {
  return async ({ log }: SeedContext): Promise<void> => {
    await createAccount(convex, ALICE);
    const bobId = await createAccount(convex, BOB);
    log(`accounts: ${ALICE.email}, ${BOB.email}`);

    const client = initClient(memoriesRootRouter, {
      baseUrl: service.url,
      baseHeaders: {
        authorization: `Bearer ${await signIn(convex, ALICE)}`,
      },
    });

    const created = await client.albums.create({
      body: { title: 'Test patterns' },
    });
    if (created.status !== 201) throw requestError('create the album', created);
    const album = created.body;

    const uploadIds: string[] = [];
    for (const fileName of (await readdir(FIXTURES)).sort()) {
      const path = `${FIXTURES}${fileName}`;
      const bytes = await readFile(path);
      const started = await client.uploads.start({
        body: {
          albumId: album.id,
          fileName,
          sizeBytes: bytes.length,
          lastModified: (await stat(path)).mtimeMs,
          checksumCrc64nvme: await crc64nvme(bytes),
        },
      });
      if (started.status !== 201)
        throw requestError(`start ${fileName}`, started);
      const upload = started.body;
      if (upload.mode !== 'single') {
        throw new Error(`${fileName} would need a ${upload.mode} upload`);
      }
      const put = await fetch(upload.url, {
        method: 'PUT',
        headers: upload.headers,
        body: bytes,
      });
      if (!put.ok) {
        throw new Error(`PUT ${fileName}: ${put.status} ${await put.text()}`);
      }
      const completed = await client.uploads.complete({
        params: { uploadId: upload.uploadId },
      });
      if (completed.status !== 204) {
        throw requestError(`complete ${fileName}`, completed);
      }
      uploadIds.push(upload.uploadId);
    }
    log(`uploaded ${uploadIds.length} files into "${album.title}"`);

    const shared = await client.albums.addMember({
      params: { albumId: album.id, userId: bobId },
    });
    if (shared.status !== 200) throw requestError('share the album', shared);

    // wait for the processing, so the album is complete once the stack says it's up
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
      if (statuses.body.every((s) => s.state === 'ready')) break;
      if (Date.now() > deadline) {
        throw new Error("the album's uploads weren't processed in time");
      }
      await sleep(1000);
    }
    log(`"${album.title}" is ready and shared with ${BOB.email}`);
  };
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
