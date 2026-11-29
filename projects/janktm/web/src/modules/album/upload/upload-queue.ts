import type { ConvexReactClient } from 'convex/react';
import { ConvexError } from 'convex/values';

import { api, type Id } from '@platform/convex-contracts';

/**
 * The browser's side of album uploads (see convex/album/uploads.ts): a queue of files, a few at a
 * time, each one `start`ed as its turn comes, sent straight to Garage on presigned URLs (big ones in
 * parts), and `complete`d. From there Convex and janktm-service take over; `statuses` follows them.
 *
 * Phones drop requests when the page is hidden, so a failed request waits until the page is visible
 * again before it's retried, and failures while hidden don't count against it.
 */

export type UploadPhase =
  /** Waiting for a turn. */
  | 'queued'
  /** Starting, sending, or completing. */
  | 'uploading'
  /** All up: Convex has it. */
  | 'uploaded'
  | 'failed'
  | 'canceled';

export type UploadEntry = {
  key: string;
  album: { id: string; title: string };
  file: File;
  name: string;
  size: number;
  /** Bytes sent so far. */
  loaded: number;
  phase: UploadPhase;
  error?: string;
  uploadId?: Id<'albumUploads'>;
};

/** Files sent at once, and parts of one big file. */
const FILE_CONCURRENCY = 3;
const PART_CONCURRENCY = 2;
/** Part URLs signed per `signParts`; they're re-signed once they're this old (they last an hour). */
const SIGN_BATCH = 10;
const PART_URL_FRESH_MS = 45 * 60 * 1000;
/** Tries per request while the page is visible. */
const MAX_ATTEMPTS = 6;
/** How often progress alone re-renders. */
const PROGRESS_EMIT_MS = 150;

/** Matches convex/album/uploadRules.ts. */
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

  constructor(private readonly convex: ConvexReactClient) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): readonly UploadEntry[] => this.entries;

  add(album: { id: string; title: string }, files: File[]): void {
    const added = files.map((file): UploadEntry => {
      const uploadable = isUploadable(file.name) && file.size > 0;
      return {
        key: crypto.randomUUID(),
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
    let uploadId: Id<'albumUploads'> | undefined;
    const onProgress = (loaded: number) =>
      this.update(key, { loaded }, { progressOnly: true });
    try {
      const started = await this.convex.action(api.album.uploads.start, {
        albumId: entry.album.id,
        fileName: entry.name,
        sizeBytes: entry.size,
        lastModified: entry.file.lastModified || undefined,
      });
      uploadId = started.uploadId;
      this.update(key, { uploadId });
      signal.throwIfAborted();

      if (started.mode === 'single') {
        const { url, contentType } = started;
        await withRetries(signal, () =>
          put(
            url,
            entry.file,
            { 'Content-Type': contentType },
            onProgress,
            signal,
          ),
        );
        await this.convex.action(api.album.uploads.complete, { uploadId });
      } else {
        const parts = await this.sendParts(
          entry,
          {
            uploadId,
            partSize: started.partSize,
            partCount: started.partCount,
          },
          onProgress,
          signal,
        );
        await this.convex.action(api.album.uploads.complete, {
          uploadId,
          parts,
        });
      }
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
        // So a retry starts over, and the multipart upload's parts go.
        this.convex
          .action(api.album.uploads.abort, { uploadId })
          .catch(ignore);
      }
    }
  }

  private async sendParts(
    entry: UploadEntry,
    {
      uploadId,
      partSize,
      partCount,
    }: { uploadId: Id<'albumUploads'>; partSize: number; partCount: number },
    onProgress: (loaded: number) => void,
    outerSignal: AbortSignal,
  ): Promise<{ partNumber: number; etag: string }[]> {
    // Stops the other parts when one fails for good.
    const controller = new AbortController();
    const signal = AbortSignal.any([outerSignal, controller.signal]);

    const urls = new Map<number, { url: string; signedAt: number }>();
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
      const promise = this.convex
        .mutation(api.album.uploads.signParts, { uploadId, partNumbers })
        .then((signed) => {
          const signedAt = Date.now();
          for (const { partNumber: n, url } of signed)
            urls.set(n, { url, signedAt });
        })
        .finally(() => signing.delete(batch));
      signing.set(batch, promise);
      return promise;
    };
    const urlFor = async (partNumber: number): Promise<string> => {
      const cached = urls.get(partNumber);
      if (cached && Date.now() - cached.signedAt < PART_URL_FRESH_MS) {
        return cached.url;
      }
      await sign(partNumber);
      const signed = urls.get(partNumber);
      if (!signed) throw new Error(`Part ${partNumber} wasn't signed`);
      return signed.url;
    };

    const loaded = new Map<number, number>();
    const etags = new Map<number, string>();
    let next = 1;
    const worker = async () => {
      while (next <= partCount) {
        const partNumber = next++;
        const start = (partNumber - 1) * partSize;
        const body = entry.file.slice(
          start,
          Math.min(start + partSize, entry.size),
        );
        const { etag } = await withRetries(
          signal,
          async () => {
            try {
              return await put(
                await urlFor(partNumber),
                body,
                {},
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
    return [...etags].map(([partNumber, etag]) => ({ partNumber, etag }));
  }
}

// MARK: requests

class HttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

class NetworkError extends Error {}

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

async function withRetries<T>(
  signal: AbortSignal,
  attempt: () => Promise<T>,
  { retryForbidden = false } = {},
): Promise<T> {
  let failures = 0;
  for (;;) {
    const hiddenAtStart = document.hidden;
    try {
      return await attempt();
    } catch (error) {
      if (signal.aborted || !isRetryable(error, retryForbidden)) throw error;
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
  storage_unavailable: "Couldn't reach storage",
  storage_error: "Storage didn't take it",
  missing_parts: "Some of it didn't make it",
  not_found: 'The album is gone',
  unauthenticated: 'Signed out',
  forbidden: "You can't upload here",
};

function describeError(error: unknown): string {
  if (error instanceof ConvexError) {
    const code = codeOf(error.data);
    return (code && ERROR_MESSAGES[code]) || 'Upload failed';
  }
  if (error instanceof NetworkError) return error.message;
  if (error instanceof HttpError) {
    return error.status === 403
      ? 'Storage refused it'
      : `Upload failed (${error.status})`;
  }
  return 'Upload failed';
}

function codeOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null || !('code' in data)) {
    return undefined;
  }
  return typeof data.code === 'string' ? data.code : undefined;
}

function unsupportedReason(file: File): string {
  return file.size === 0
    ? 'The file is empty'
    : (ERROR_MESSAGES.unsupported_file ?? '');
}
