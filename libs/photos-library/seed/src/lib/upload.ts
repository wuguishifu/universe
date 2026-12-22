import { Crc64Nvme } from '@aws-sdk/checksums/crc';
import { initClient, initContract } from '@ts-rest/core';

import { setTimeout as sleep } from 'node:timers/promises';

import { albumsRoutes, uploadsRoutes } from '@libs/photos-library-contracts';

import type { SampleFile } from './sample-media';

const UPLOAD_TIMEOUT_MS = 300_000;
const UPLOADS_AT_ONCE = 8;

const c = initContract();

/** The routes every app mounts the photos library at, which is all a seed needs. */
const seedRouter = c.router(
  {
    albums: c.router(albumsRoutes, { pathPrefix: '/albums' }),
    uploads: c.router(uploadsRoutes, { pathPrefix: '/uploads' }),
  },
  { pathPrefix: '/api', strictStatusCodes: true },
);

export type PhotosLibraryClient = ReturnType<typeof photosLibraryClient>;

/** Calls an app's photos library (memories-service, janktm-service) as a signed-in user. */
export function photosLibraryClient(baseUrl: string, token: string) {
  return initClient(seedRouter, {
    baseUrl,
    baseHeaders: { authorization: `Bearer ${token}` },
  });
}

export interface SeedUpload {
  file: SampleFile;
  /** When it was taken, in epoch milliseconds: none of the files say, so they're dated by this. */
  takenAt: number;
}

/** Makes an album, and returns its ID. */
export async function createAlbum(
  client: PhotosLibraryClient,
  title: string,
): Promise<string> {
  const created = await client.albums.create({ body: { title } });
  if (created.status !== 201) throw requestError(`create "${title}"`, created);
  return created.body.id;
}

/**
 * Uploads files into an album as the web app does, a few at a time, and returns their uploads'
 * IDs. Wait for them with `waitUntilProcessed`.
 */
export async function uploadToAlbum(
  client: PhotosLibraryClient,
  albumId: string,
  uploads: SeedUpload[],
): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < uploads.length; i += UPLOADS_AT_ONCE) {
    ids.push(
      ...(await Promise.all(
        uploads
          .slice(i, i + UPLOADS_AT_ONCE)
          .map(({ file, takenAt }) => upload(client, albumId, file, takenAt)),
      )),
    );
  }
  return ids;
}

/** Sends a file as the web app does, and returns its upload's ID. */
async function upload(
  client: PhotosLibraryClient,
  albumId: string,
  { fileName, bytes }: SampleFile,
  takenAt: number,
): Promise<string> {
  const started = await client.uploads.start({
    body: {
      albumId,
      fileName,
      sizeBytes: bytes.length,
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

/**
 * Waits until every upload is processed, so the data is complete once the stack says it's up. Only
 * whoever uploaded a file can ask how it's going, so `client` has to be its uploader's.
 */
export async function waitUntilProcessed(
  client: PhotosLibraryClient,
  uploadIds: string[],
): Promise<void> {
  const deadline = Date.now() + UPLOAD_TIMEOUT_MS;
  for (;;) {
    const statuses = await client.uploads.statuses({ body: { uploadIds } });
    if (statuses.status !== 200) throw requestError('get statuses', statuses);
    // the route leaves out uploads that aren't the caller's, which would pass for ready below
    const found = new Set(statuses.body.map((s) => s.uploadId));
    const missing = uploadIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new Error(
        `${missing.length} uploads aren't the caller's, so their processing can't be followed`,
      );
    }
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

/** base64 of the CRC64NVME, as the upload routes take it. */
async function crc64nvme(bytes: Uint8Array): Promise<string> {
  const checksum = new Crc64Nvme();
  checksum.update(bytes);
  return Buffer.from(await checksum.digest()).toString('base64');
}

export function requestError(
  action: string,
  response: { status: number; body: unknown },
): Error {
  return new Error(
    `couldn't ${action}: ${response.status} ${JSON.stringify(response.body)}`,
  );
}
