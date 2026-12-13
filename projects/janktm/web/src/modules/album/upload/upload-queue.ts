import { Crc64Nvme } from '@aws-sdk/checksums/crc';

import type {
  StartedUpload,
  StartUploadBody,
} from '@projects/janktm-contracts';

import { JanktmRequestError } from '../../janktm-service/janktm-service-provider';

/**
 * The browser's side of album uploads (janktm-service's uploads routes): a queue of files, a few at
 * a time, each one `start`ed as its turn comes, sent straight to storage on presigned URLs (big ones
 * in parts), and `complete`d. The browser makes every request to storage, a multipart upload's
 * create and complete included; janktm-service only signs them. From there janktm-service takes
 * over, and `statuses` follows it.
 *
 * Every PUT is signed with the CRC64NVME of what it sends (the whole file, or one part), computed
 * here just before it's signed. Garage refuses bytes that don't match, and keeps the whole file's
 * checksum, which is how a file already in the album is told apart.
 *
 * Phones drop requests when the page is hidden, so a failed request waits until the page is visible
 * again before it's retried, and failures while hidden don't count against it.
 */

export type UploadPhase =
  /** Waiting for a turn. */
  | 'queued'
  /** Starting, sending, or completing. */
  | 'uploading'
  /** All up: janktm-service has it. */
  | 'uploaded'
  | 'failed'
  | 'canceled';

export type UploadEntry = {
  key: string;
  /** Which `add` it came from: each is a batch, numbered in order. */
  batch: number;
  album: { id: string; title: string };
  file: File;
  name: string;
  size: number;
  /** Bytes sent so far. */
  loaded: number;
  phase: UploadPhase;
  error?: string;
  uploadId?: string;
};

/** janktm-service's uploads routes, as the queue calls them (see upload-provider.tsx). */
export type UploadsApi = {
  start(body: StartUploadBody): Promise<StartedUpload>;
  signParts(
    uploadId: string,
    body: {
      s3UploadId: string;
      parts: { partNumber: number; checksumCrc64nvme: string }[];
    },
  ): Promise<{
    parts: {
      partNumber: number;
      url: string;
      headers: Record<string, string>;
    }[];
    completeUrl: string;
  }>;
  complete(uploadId: string): Promise<void>;
  abort(
    uploadId: string,
    s3UploadId?: string,
  ): Promise<{ abortUrl: string | null }>;
};

/** Files sent at once, and parts of one big file. */
const FILE_CONCURRENCY = 3;
const PART_CONCURRENCY = 2;
/** Part URLs signed per `signParts`; URLs are re-signed once they're this old (they last an hour). */
const SIGN_BATCH = 10;
const URL_FRESH_MS = 45 * 60 * 1000;
/** Tries per request while the page is visible. */
const MAX_ATTEMPTS = 6;
/** How often progress alone re-renders. */
const PROGRESS_EMIT_MS = 150;
/** Files up to this go up in one PUT. Matches janktm-service's upload-rules.ts. */
const MULTIPART_THRESHOLD_BYTES = 32 * 1024 ** 2;
/** Read at once for a checksum, so a big part never sits in memory whole. */
const CHECKSUM_CHUNK_BYTES = 4 * 1024 ** 2;

/** Matches janktm-service's upload-rules.ts. */
const EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.heic',
  '.heif',
  '.png',
  '.gif',
  '.mov',
  '.mp4',
]);
export const UPLOAD_ACCEPT = 'image/*,video/*,.heic,.heif,.mov,.mp4';

export function isUploadable(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && EXTENSIONS.has(name.slice(dot).toLowerCase());
}

export class UploadQueue {
  private entries: readonly UploadEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly running = new Map<string, AbortController>();
  private emitTimer: ReturnType<typeof setTimeout> | undefined;
  private batches = 0;

  constructor(private readonly api: UploadsApi) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): readonly UploadEntry[] => this.entries;

  add(album: { id: string; title: string }, files: File[]): void {
    const batch = ++this.batches;
    const added = files.map((file): UploadEntry => {
      const uploadable = isUploadable(file.name) && file.size > 0;
      return {
        key: crypto.randomUUID(),
        batch,
        album,
        file,
        name: file.name,
        size: file.size,
        loaded: 0,
        phase: uploadable ? 'queued' : 'failed',
        ...(uploadable ? {} : { error: unsupportedReason(file) }),
      };
    });
    this.entries = [...this.entries, ...added];
    this.emit();
    this.pump();
  }

  /** Sends a failed or canceled file again, as a new upload. */
  retry(key: string): void {
    const entry = this.find(key);
    if (!entry || !isUploadable(entry.name)) return;
    this.update(key, {
      phase: 'queued',
      loaded: 0,
      error: undefined,
      uploadId: undefined,
    });
    this.pump();
  }

  cancel(key: string): void {
    const entry = this.find(key);
    if (entry?.phase === 'queued') this.update(key, { phase: 'canceled' });
    this.running.get(key)?.abort();
  }

  /** Cancels everything waiting or going (the queue's owner is going away). */
  cancelAll(): void {
    // Queued ones first, so a canceled upload's `pump` doesn't start the next.
    this.entries = this.entries.map((entry) =>
      entry.phase === 'queued' ? { ...entry, phase: 'canceled' } : entry,
    );
    this.emit();
    for (const controller of this.running.values()) controller.abort();
  }

  /** Forgets these entries (the tray's dismiss), canceling any still going. */
  remove(keys: Iterable<string>): void {
    const removing = new Set(keys);
    for (const key of removing) this.running.get(key)?.abort();
    this.entries = this.entries.filter((entry) => !removing.has(entry.key));
    this.emit();
  }

  private find(key: string): UploadEntry | undefined {
    return this.entries.find((entry) => entry.key === key);
  }

  private update(
    key: string,
    patch: Partial<UploadEntry>,
    { progressOnly = false } = {},
  ): void {
    this.entries = this.entries.map((entry) =>
      entry.key === key ? { ...entry, ...patch } : entry,
    );
    if (progressOnly) {
      this.emitTimer ??= setTimeout(() => this.emit(), PROGRESS_EMIT_MS);
    } else {
      this.emit();
    }
  }

  private emit(): void {
    clearTimeout(this.emitTimer);
    this.emitTimer = undefined;
    for (const listener of this.listeners) listener();
  }

  private pump(): void {
    while (this.running.size < FILE_CONCURRENCY) {
      const next = this.entries.find(
        (entry) => entry.phase === 'queued' && !this.running.has(entry.key),
      );
      if (!next) return;
      const controller = new AbortController();
      this.running.set(next.key, controller);
      this.update(next.key, { phase: 'uploading' });
      void this.send(next, controller.signal).finally(() => {
        this.running.delete(next.key);
        this.pump();
      });
    }
  }

  private async send(entry: UploadEntry, signal: AbortSignal): Promise<void> {
    const { key } = entry;
    let uploadId: string | undefined;
    let s3UploadId: string | undefined;
    const onProgress = (loaded: number) =>
      this.update(key, { loaded }, { progressOnly: true });
    try {
      // A single PUT is signed with the whole file's checksum; parts get theirs as they're signed.
      const checksumCrc64nvme =
        entry.size <= MULTIPART_THRESHOLD_BYTES
          ? await crc64nvme(entry.file, signal)
          : undefined;
      // Each `start` makes a new upload, so it's only sent again when the service says it didn't
      // make one (429). Sent while the page is hidden, a phone could drop it after it got there.
      await whenVisible(signal);
      const started = await withRetries(
        signal,
        () =>
          this.api.start({
            albumId: entry.album.id,
            fileName: entry.name,
            sizeBytes: entry.size,
            lastModified: entry.file.lastModified || undefined,
            checksumCrc64nvme,
          }),
        {
          retryIf: (error) =>
            error instanceof JanktmRequestError && error.status === 429,
        },
      );
      const startedId = started.uploadId;
      uploadId = startedId;
      this.update(key, { uploadId });
      signal.throwIfAborted();

      if (started.mode === 'single') {
        const { url, headers } = started;
        await withRetries(signal, () =>
          put(url, entry.file, headers, onProgress, signal),
        );
      } else {
        const { createUrl, createHeaders } = started;
        const created = await withRetries(signal, () =>
          createMultipart(createUrl, createHeaders, signal),
        );
        s3UploadId = created;
        const multipart = { uploadId: startedId, s3UploadId: created };
        const { parts, completeUrl } = await this.sendParts(
          entry,
          {
            ...multipart,
            partSize: started.partSize,
            partCount: started.partCount,
          },
          onProgress,
          signal,
        );
        const url =
          Date.now() - completeUrl.signedAt < URL_FRESH_MS
            ? completeUrl.url
            : (
                await withRetries(signal, () =>
                  this.api.signParts(startedId, {
                    s3UploadId: created,
                    parts: [],
                  }),
                )
              ).completeUrl;
        await withRetries(signal, () => completeMultipart(url, parts, signal));
      }
      await withRetries(signal, () => this.api.complete(startedId));
      this.update(key, { phase: 'uploaded', loaded: entry.size });
    } catch (error) {
      const canceled = signal.aborted;
      if (this.find(key)) {
        this.update(
          key,
          canceled
            ? { phase: 'canceled' }
            : { phase: 'failed', error: describeError(error) },
        );
      }
      if (uploadId) {
        // So a retry starts over, and a multipart upload's parts go.
        this.api
          .abort(uploadId, s3UploadId)
          .then(async ({ abortUrl }) => {
            if (abortUrl) await fetch(abortUrl, { method: 'DELETE' });
          })
          .catch(ignore);
      }
    }
  }

  private async sendParts(
    entry: UploadEntry,
    {
      uploadId,
      s3UploadId,
      partSize,
      partCount,
    }: {
      uploadId: string;
      s3UploadId: string;
      partSize: number;
      partCount: number;
    },
    onProgress: (loaded: number) => void,
    outerSignal: AbortSignal,
  ): Promise<{
    parts: { partNumber: number; etag: string }[];
    /** The latest completion URL `signParts` gave. */
    completeUrl: { url: string; signedAt: number };
  }> {
    // Stops the other parts when one fails for good.
    const controller = new AbortController();
    const signal = AbortSignal.any([outerSignal, controller.signal]);

    const partBody = (partNumber: number): Blob => {
      const start = (partNumber - 1) * partSize;
      return entry.file.slice(start, Math.min(start + partSize, entry.size));
    };
    /** Each part's checksum, computed once, for signing it again if its URL expires. */
    const checksums = new Map<number, string>();
    const urls = new Map<
      number,
      { url: string; headers: Record<string, string>; signedAt: number }
    >();
    let completeUrl = { url: '', signedAt: 0 };
    const signing = new Map<number, Promise<void>>();
    const sign = (partNumber: number): Promise<void> => {
      const batch = Math.floor((partNumber - 1) / SIGN_BATCH);
      const pending = signing.get(batch);
      if (pending) return pending;
      const first = batch * SIGN_BATCH + 1;
      const partNumbers = Array.from(
        { length: Math.min(SIGN_BATCH, partCount - first + 1) },
        (_, i) => first + i,
      );
      const promise = (async () => {
        const parts: { partNumber: number; checksumCrc64nvme: string }[] = [];
        for (const n of partNumbers) {
          let checksum = checksums.get(n);
          if (checksum === undefined) {
            checksum = await crc64nvme(partBody(n), signal);
            checksums.set(n, checksum);
          }
          parts.push({ partNumber: n, checksumCrc64nvme: checksum });
        }
        const signed = await withRetries(signal, () =>
          this.api.signParts(uploadId, { s3UploadId, parts }),
        );
        const signedAt = Date.now();
        for (const { partNumber: n, url, headers } of signed.parts) {
          urls.set(n, { url, headers, signedAt });
        }
        completeUrl = { url: signed.completeUrl, signedAt };
      })().finally(() => signing.delete(batch));
      signing.set(batch, promise);
      return promise;
    };
    const urlFor = async (
      partNumber: number,
    ): Promise<{ url: string; headers: Record<string, string> }> => {
      const cached = urls.get(partNumber);
      if (cached && Date.now() - cached.signedAt < URL_FRESH_MS) {
        return cached;
      }
      await sign(partNumber);
      const signed = urls.get(partNumber);
      if (!signed) throw new Error(`Part ${partNumber} wasn't signed`);
      return signed;
    };

    const loaded = new Map<number, number>();
    const etags = new Map<number, string>();
    let next = 1;
    const worker = async () => {
      while (next <= partCount) {
        const partNumber = next++;
        const body = partBody(partNumber);
        const { etag } = await withRetries(
          signal,
          async () => {
            try {
              const { url, headers } = await urlFor(partNumber);
              return await put(
                url,
                body,
                headers,
                (bytes) => {
                  loaded.set(partNumber, bytes);
                  onProgress(sum(loaded.values()));
                },
                signal,
              );
            } catch (error) {
              // Most likely expired: sign it again for the retry.
              if (error instanceof HttpError && error.status === 403) {
                urls.delete(partNumber);
              }
              throw error;
            }
          },
          { retryForbidden: true },
        );
        if (!etag) {
          throw new Error(
            "Couldn't read the part's ETag (is it exposed by CORS?)",
          );
        }
        etags.set(partNumber, etag);
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(PART_CONCURRENCY, partCount) }, worker),
      );
    } catch (error) {
      controller.abort();
      throw error;
    }
    return {
      parts: [...etags].map(([partNumber, etag]) => ({ partNumber, etag })),
      completeUrl,
    };
  }
}

// MARK: requests

class HttpError extends Error {
  readonly status: number;
  /** S3's error code, when the response had one. */
  readonly code: string | undefined;

  constructor(status: number, code?: string) {
    super(`HTTP ${status}${code ? ` ${code}` : ''}`);
    this.status = status;
    this.code = code;
  }
}

/** A request that never got an answer. */
export class NetworkError extends Error {}

/** A fetch whose failures are HttpError or NetworkError (or the abort), like `put`'s. */
async function request(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new NetworkError(
      error instanceof Error ? error.message : 'Lost connection',
    );
  }
  const body = await res.text();
  // CompleteMultipartUpload can fail with a 200 whose body is an <Error>: S3 says to retry it.
  if (!res.ok || body.includes('<Error>')) {
    throw new HttpError(res.ok ? 500 : res.status, xmlValue(body, 'Code'));
  }
  return body;
}

/** Starts a multipart upload on its presigned URL; returns S3's upload ID. */
async function createMultipart(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<string> {
  const body = await request(url, { method: 'POST', headers }, signal);
  const uploadId = xmlValue(body, 'UploadId');
  if (!uploadId) throw new Error('Storage gave no upload ID');
  return uploadId;
}

async function completeMultipart(
  url: string,
  parts: { partNumber: number; etag: string }[],
  signal: AbortSignal,
): Promise<void> {
  try {
    await request(
      url,
      { method: 'POST', body: completeMultipartBody(parts) },
      signal,
    );
  } catch (error) {
    // An earlier try completed it, and its response got lost. If it's really gone, janktm-service
    // won't find the file and fails it.
    if (error instanceof HttpError && error.code === 'NoSuchUpload') return;
    throw error;
  }
}

export function completeMultipartBody(
  parts: { partNumber: number; etag: string }[],
): string {
  const xml = [...parts]
    .sort((a, b) => a.partNumber - b.partNumber)
    .map(
      ({ partNumber, etag }) =>
        `<Part><PartNumber>${partNumber}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`,
    )
    .join('');
  return `<CompleteMultipartUpload>${xml}</CompleteMultipartUpload>`;
}

function xmlValue(xml: string, tag: string): string | undefined {
  return new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];
}

const XML_ENTITIES: Record<string, string> = {
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;',
  "'": '&apos;',
  '"': '&quot;',
};

/** ETags come quoted; the AWS SDK sends them as `&quot;…&quot;` too. */
function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (c) => XML_ENTITIES[c] ?? c);
}

/** A PUT with upload progress, which fetch doesn't give. Resolves with the response's ETag. */
function put(
  url: string,
  body: Blob,
  headers: Record<string, string>,
  onProgress: (loaded: number) => void,
  signal: AbortSignal,
): Promise<{ etag: string | null }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    xhr.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) {
      xhr.setRequestHeader(name, value);
    }
    onProgress(0);
    xhr.upload.onprogress = (event) => onProgress(event.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(body.size);
        resolve({ etag: xhr.getResponseHeader('ETag') });
      } else {
        reject(new HttpError(xhr.status));
      }
    };
    xhr.onerror = () => reject(new NetworkError('Lost connection'));
    xhr.ontimeout = () => reject(new NetworkError('Timed out'));
    xhr.onabort = () => reject(signal.reason);
    xhr.onloadend = () => signal.removeEventListener('abort', onAbort);
    xhr.send(body);
  });
}

/**
 * A blob's CRC64NVME, base64, as S3 has it. Read a chunk at a time, so a part is never in memory
 * whole and the page gets a turn between chunks.
 */
async function crc64nvme(blob: Blob, signal: AbortSignal): Promise<string> {
  const crc = new Crc64Nvme();
  for (let start = 0; start < blob.size; start += CHECKSUM_CHUNK_BYTES) {
    signal.throwIfAborted();
    const chunk = await blob
      .slice(start, start + CHECKSUM_CHUNK_BYTES)
      .arrayBuffer();
    crc.update(new Uint8Array(chunk));
  }
  const digest = await crc.digest();
  let binary = '';
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function withRetries<T>(
  signal: AbortSignal,
  attempt: () => Promise<T>,
  {
    retryForbidden = false,
    retryIf = (error: unknown) => isRetryable(error, retryForbidden),
  }: {
    retryForbidden?: boolean;
    /** Which failures to try again. Default: lost connections, timeouts, 429s and 5xx. */
    retryIf?: (error: unknown) => boolean;
  } = {},
): Promise<T> {
  let failures = 0;
  for (;;) {
    const hiddenAtStart = document.hidden;
    try {
      return await attempt();
    } catch (error) {
      if (signal.aborted || !retryIf(error)) throw error;
      // A phone that hid the page dropped the request: that's not the request's fault.
      if (!hiddenAtStart && !document.hidden) failures++;
      if (failures >= MAX_ATTEMPTS) throw error;
      await whenVisible(signal);
      await sleep(Math.min(1000 * 2 ** failures, 30_000), signal);
    }
  }
}

function isRetryable(error: unknown, retryForbidden: boolean): boolean {
  if (error instanceof NetworkError) return true;
  if (error instanceof JanktmRequestError) {
    return error.status >= 500 || error.status === 429;
  }
  if (!(error instanceof HttpError)) return false;
  const { status } = error;
  return (
    status === 0 ||
    status === 408 ||
    status === 429 ||
    status >= 500 ||
    (retryForbidden && status === 403)
  );
}

function whenVisible(signal: AbortSignal): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', done);
      signal.removeEventListener('abort', stop);
      resolve();
    };
    const stop = () => {
      document.removeEventListener('visibilitychange', done);
      reject(signal.reason);
    };
    document.addEventListener('visibilitychange', done);
    signal.addEventListener('abort', stop, { once: true });
  });
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** The upload expires by itself if this doesn't get through. */
function ignore(): void {
  return;
}

function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

// MARK: messages

const ERROR_MESSAGES: Record<string, string> = {
  unsupported_file: 'Not a photo or video the album takes',
  empty_file: 'The file is empty',
  too_large: 'Too big (16 GB at most)',
  too_many_uploads: 'Too many uploads at once; retry in a bit',
  bad_checksum: "Couldn't read the file",
  not_started: "Storage didn't start it",
  bad_upload: "Storage didn't start it",
  not_found: 'The album is gone',
  not_uploading: 'The upload was stopped',
  unauthenticated: 'Signed out',
};

function describeError(error: unknown): string {
  if (error instanceof JanktmRequestError) {
    if (error.status === 403) return "You can't upload here";
    return (error.code && ERROR_MESSAGES[error.code]) || 'Upload failed';
  }
  if (error instanceof NetworkError) return error.message;
  if (error instanceof HttpError) {
    return error.status === 403
      ? 'Storage refused it'
      : `Upload failed (${error.status})`;
  }
  return 'Upload failed';
}

function unsupportedReason(file: File): string {
  return file.size === 0
    ? 'The file is empty'
    : (ERROR_MESSAGES.unsupported_file ?? '');
}
