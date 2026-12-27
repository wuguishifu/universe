import { createReadStream } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';

import {
  type ByteRange,
  crc64nvme,
  HttpError,
  NetworkError,
  type UploadPlatform,
} from '@libs/photos-library-client';
import {
  isSidecar,
  readContentIdentifier,
  readSidecarDate,
} from '@libs/photos-library-media';

import type { Connection } from './connection';
import type { SourceFile } from './scan';

/** A connection this long without a byte either way is dead. */
const STALLED_MS = 120_000;

const agents = {
  'http:': new http.Agent({ keepAlive: true }),
  'https:': new https.Agent({ keepAlive: true }),
};

/**
 * The upload queue in Node: files on disk, streamed as they're sent. A lost connection counts as the
 * app being hidden, which is how the queue knows to wait rather than use up a file's retries.
 */
export function nodeUploads(
  connection: Connection,
  onSent: (bytes: number) => void = () => undefined,
): UploadPlatform<SourceFile> {
  return {
    describe: ({ name, size, mtimeMs }) => ({
      name,
      size,
      lastModified: Math.round(mtimeMs),
    }),
    checksum: ({ path }, { start, end }, signal) =>
      withReader(path, (read) =>
        crc64nvme(
          end - start,
          (from, to) => read(start + from, start + to),
          signal,
        ),
      ),
    put: async (url, { path }, range, headers, onProgress, signal) => {
      connection.usesStorage(url);
      let loaded = 0;
      try {
        return await put(url, path, range, headers, signal, (bytes) => {
          loaded += bytes;
          onSent(bytes);
          onProgress(loaded);
        });
      } catch (error) {
        if (
          error instanceof NetworkError ||
          (error instanceof HttpError && error.status >= 500)
        ) {
          await connection.check();
        }
        throw error;
      }
    },
    fetch: async (url, init) => {
      connection.usesStorage(url);
      try {
        const response = await fetch(url, init);
        if (response.status >= 500) await connection.check();
        return response;
      } catch (error) {
        if (!init.signal?.aborted) await connection.check();
        throw error;
      }
    },
    isHidden: () => connection.offline,
    whenVisible: (signal) => connection.whenOnline(signal),
    sidecars: {
      is: isSidecar,
      takenAt: async ({ path }) =>
        readSidecarDate(await readFile(path, 'utf8')),
    },
    contentIdentifier: (file) =>
      withReader(file.path, (read) =>
        // Its ranges include their last byte.
        readContentIdentifier(file, (start, end) => read(start, end + 1)),
      ),
  };
}

/** Opens a file for `use` to read byte ranges of: from `start`, up to but not including `end`. */
async function withReader<T>(
  path: string,
  use: (
    read: (start: number, end: number) => Promise<Uint8Array>,
  ) => Promise<T>,
): Promise<T> {
  const handle = await open(path);
  try {
    return await use(async (start, end) => {
      const buffer = new Uint8Array(Math.max(0, end - start));
      let filled = 0;
      while (filled < buffer.length) {
        const { bytesRead } = await handle.read(
          buffer,
          filled,
          buffer.length - filled,
          start + filled,
        );
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      return buffer.subarray(0, filled);
    });
  } finally {
    await handle.close();
  }
}

/**
 * PUTs a range of a file. `fetch` can't say how far it's got, and sends a stream without the
 * `Content-Length` that storage checks.
 */
function put(
  url: string,
  path: string,
  { start, end }: ByteRange,
  headers: Record<string, string>,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
): Promise<{ etag: string | null }> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const secure = new URL(url).protocol === 'https:';
    const request = (secure ? https : http).request(url, {
      method: 'PUT',
      headers: { ...headers, 'content-length': String(end - start) },
      agent: agents[secure ? 'https:' : 'http:'],
      signal,
      timeout: STALLED_MS,
    });
    // Streams' `end` is the last byte, not the one after it.
    const body = createReadStream(path, { start, end: end - 1 });
    const fail = (error: unknown) => {
      body.destroy();
      request.destroy();
      reject(error);
    };
    body.on('data', (chunk) => onBytes(chunk.length));
    // Reading failed, so sending it again won't go any better.
    body.on('error', fail);
    request.on('timeout', () => fail(new NetworkError('Timed out')));
    request.on('error', (error) =>
      fail(signal.aborted ? signal.reason : new NetworkError(error.message)),
    );
    request.on('response', (response) => {
      const status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        // It may answer before it has the whole body: stop sending.
        fail(new HttpError(status));
        return;
      }
      response.on('error', (error) => fail(new NetworkError(error.message)));
      response.on('end', () =>
        resolve({ etag: response.headers.etag ?? null }),
      );
      response.resume();
    });
    body.pipe(request);
  });
}
