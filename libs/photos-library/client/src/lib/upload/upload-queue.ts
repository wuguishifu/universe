import { Crc64Nvme } from '@aws-sdk/checksums/crc';
import { ORPCError } from '@orpc/client';

import {
  MAX_MOTION_BYTES,
  type StartedUpload,
  type StartUploadBody,
} from '@libs/photos-library-contracts';

/**
 * The client's side of album uploads (the service's uploads routes): a queue of files, a few at a
 * time, each one `start`ed as its turn comes, sent straight to storage on presigned URLs (big ones
 * in parts), and `complete`d. The client makes every request to storage, a multipart upload's
 * create and complete included; the service only signs them. From there the service takes
 * over, and `statuses` follows it.
 *
 * Every PUT is signed with the CRC64NVME of what it sends (the whole file, or one part), computed
 * just before it's signed. Garage refuses bytes that don't match, and keeps the whole file's
 * checksum, which is how a file already in the album is told apart. A single PUT's file the album
 * already has isn't sent at all: `start` says it's a duplicate.
 *
 * Reading and sending a file's bytes is the platform's (`UploadPlatform`): a browser has `File`s and
 * XHR, a phone app its own files. So is knowing when the app is in the background: phones drop
 * requests then, so a failed request waits until it's in front again before it's retried, and
 * failures while it was hidden don't count against it.
 *
 * A Live Photo exported as two files (a HEIC or JPEG, and a MOV of the same name) goes up as one
 * upload, if the platform can read the content identifier Apple gave each half
 * (`UploadPlatform.contentIdentifier`): files are paired by name as they're added, and sent together
 * only if their identifiers match. A pair that doesn't goes up as two files. A phone's photo picker
 * hands over both halves of the photo that was picked (`describe`'s `motion`), so those aren't paired by
 * name, and if the video can't go with its still, the still goes up alone.
 *
 * It sticks to what React Native has too: no `crypto.randomUUID`, `AbortSignal.any` or
 * `signal.throwIfAborted`, and an abort's `reason` may be missing.
 */

export type UploadPhase =
  /** Waiting for a turn. */
  | 'queued'
  /** Starting, sending, or completing. */
  | 'uploading'
  /** All up: the service has it. */
  | 'uploaded'
  | 'failed'
  | 'canceled';

/** The album files are for, or null for only the uploader's library, in an app that has those. */
export type UploadDestination = {
  id: string;
  /** What to call it: the album, or the part of it. */
  title: string;
  /** The ID of a part of the album, in an app that has those (see `createUploadsApi`). */
  part?: string;
} | null;

export type UploadEntry<F> = {
  key: string;
  /** Which `add` it came from: each is a batch, numbered in order. */
  batch: number;
  album: UploadDestination;
  file: F;
  name: string;
  /** Bytes it sends: the file's, and its Live Photo video's. */
  size: number;
  /**
   * A Live Photo's video, sent with its still (`file`). `picked` if it came with the still, rather than
   * as a file of its own.
   */
  motion?: {
    file: F;
    name: string;
    size: number;
    picked?: boolean;
    sidecar?: F;
  };
  /** Its XMP sidecar, read for its date and not sent. */
  sidecar?: F;
  /** Bytes sent so far. */
  loaded: number;
  phase: UploadPhase;
  error?: string;
  uploadId?: string;
};

/** The service's uploads routes, as the queue calls them (see uploads-api.ts). */
export type UploadsApi = {
  /** `part` is the destination's, if it has one. */
  start(body: StartUploadBody, part?: string): Promise<StartedUpload>;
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

/** A byte range of a file: from `start`, up to but not including `end`. */
export type ByteRange = { start: number; end: number };

/**
 * What the queue needs from the platform it runs on, for its kind of file `F`. `put` fails with
 * `HttpError` for an answer that isn't 2xx and `NetworkError` for none, so the queue knows what
 * to retry.
 */
export type UploadPlatform<F> = {
  /**
   * `motion` is a Live Photo's video, when what was picked is the photo and not its two files. It needs
   * `contentIdentifier` too, and isn't sent without its still.
   */
  describe(file: F): {
    name: string;
    size: number;
    lastModified?: number;
    motion?: F;
  };
  /** The range's CRC64NVME, base64, as S3 has it (`crc64nvme` computes it from the bytes). */
  checksum(file: F, range: ByteRange, signal: AbortSignal): Promise<string>;
  /** PUTs the range to `url` with `headers`, reporting bytes sent; resolves with the ETag. */
  put(
    url: string,
    file: F,
    range: ByteRange,
    headers: Record<string, string>,
    onProgress: (loaded: number) => void,
    signal: AbortSignal,
  ): Promise<{ etag: string | null }>;
  /** Makes the other requests to storage (default: the global `fetch`). It fails like that does. */
  fetch?(url: string, init: RequestInit): Promise<Response>;
  /** Whether the app is hidden (a background tab, or a phone app that's not in front). */
  isHidden(): boolean;
  /** Resolves once it isn't hidden (at once if it isn't now), or rejects when `signal` aborts. */
  whenVisible(signal: AbortSignal): Promise<void>;
  /**
   * The Live Photo ID Apple gave the file, if it has one (`readContentIdentifier` in
   * @libs/photos-library-media). Without this, Live Photos' halves go up as two files.
   */
  contentIdentifier?(file: F): Promise<string | undefined>;
  /**
   * XMP sidecars, picked with the files they're about: which files are one, and when it says its
   * photo was taken, in ms (`isSidecar` and `readSidecarDate` in @libs/photos-library-media).
   * Without this, they're files the album doesn't take.
   */
  sidecars?: {
    is(name: string): boolean;
    takenAt(file: F): Promise<number | undefined>;
  };
};

/** Files sent at once (unless the queue's told otherwise), and parts of one big file. */
const FILE_CONCURRENCY = 3;
const PART_CONCURRENCY = 2;
/** Part URLs signed per `signParts`; URLs are re-signed once they're this old (they last an hour). */
const SIGN_BATCH = 10;
const URL_FRESH_MS = 45 * 60 * 1000;
/** Tries per request while the app is in front. */
const MAX_ATTEMPTS = 6;
/** How often progress alone re-renders. */
const PROGRESS_EMIT_MS = 150;
/** Files up to this go up in one PUT. Matches @libs/photos-library-core's upload-rules.ts. */
const MULTIPART_THRESHOLD_BYTES = 32 * 1024 ** 2;
/** Read at once for a checksum, so a big part never sits in memory whole. */
const CHECKSUM_CHUNK_BYTES = 4 * 1024 ** 2;

/** Matches @libs/photos-library-core's upload-rules.ts. */
const EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.heic',
  '.heif',
  '.png',
  '.gif',
  '.bmp',
  '.mov',
  '.mp4',
]);

export function isUploadable(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && EXTENSIONS.has(name.slice(dot).toLowerCase());
}

/** A Live Photo's still is a HEIC or JPEG, and its video a MOV. */
const LIVE_PHOTO_STILLS = new Set(['.heic', '.heif', '.jpg', '.jpeg']);

/** Which half of a Live Photo a file could be, if the service would take it as one. */
function livePhotoHalf(file: {
  name: string;
  size: number;
}): 'still' | 'video' | undefined {
  const dot = file.name.lastIndexOf('.');
  if (dot <= 0 || file.size <= 0) return undefined;
  const extension = file.name.slice(dot).toLowerCase();
  if (LIVE_PHOTO_STILLS.has(extension)) return 'still';
  return extension === '.mov' && file.size <= MAX_MOTION_BYTES
    ? 'video'
    : undefined;
}

/**
 * Which files might be a Live Photo's two halves, by index: still to video. A still and a MOV
 * pair when their names differ only in extension (ignoring case), and no other file has that name.
 * Only a guess: their content identifiers decide. A still that has its video already (`motion`) is left
 * out.
 */
export function livePhotoCandidates(
  files: readonly { name: string; size: number; motion?: unknown }[],
): Map<number, number> {
  const byName = new Map<string, { stills: number[]; videos: number[] }>();
  files.forEach((file, i) => {
    const half = livePhotoHalf(file);
    if (!half || file.motion !== undefined) return;
    const base = stemOf(file.name);
    const group = byName.get(base) ?? { stills: [], videos: [] };
    (half === 'still' ? group.stills : group.videos).push(i);
    byName.set(base, group);
  });
  const pairs = new Map<number, number>();
  for (const { stills, videos } of byName.values()) {
    const [still] = stills;
    const [video] = videos;
    if (stills.length === 1 && videos.length === 1) {
      if (still !== undefined && video !== undefined) pairs.set(still, video);
    }
  }
  return pairs;
}

/** A file's name without its last extension, for comparing. */
function stemOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name).toLowerCase();
}

/** Whether a sidecar has its file's whole name, like `IMG_1.JPG.xmp` for `IMG_1.JPG`. */
export function namesInFull(sidecar: string, file: string): boolean {
  return stemOf(sidecar) === file.toLowerCase();
}

/**
 * Which file each XMP sidecar is about, by index: file to sidecar. A sidecar is named for its file
 * in full (`IMG_1.JPG.xmp`) or without its extension (`IMG_1.xmp`), ignoring case, and the full name
 * wins. One that more than one file could go with is left out, since it doesn't say which it's about,
 * and so are several that could go with the same file.
 */
export function sidecarsOf(
  files: readonly { name: string }[],
  isSidecar: (name: string) => boolean,
  /** Live Photos' videos, which only a sidecar with their full name goes with. */
  videos: ReadonlySet<number>,
): Map<number, number> {
  const byName = new Map<string, number[]>();
  const byStem = new Map<string, number[]>();
  const push = <K>(map: Map<K, number[]>, key: K, i: number) =>
    map.set(key, [...(map.get(key) ?? []), i]);
  files.forEach(({ name }, i) => {
    if (!isUploadable(name)) return;
    push(byName, name.toLowerCase(), i);
    if (!videos.has(i)) push(byStem, stemOf(name), i);
  });
  const inFull = new Map<number, number[]>();
  const inPart = new Map<number, number[]>();
  files.forEach(({ name }, i) => {
    if (!isSidecar(name)) return;
    const stem = stemOf(name);
    const named = byName.get(stem);
    const [file, ...others] = named ?? byStem.get(stem) ?? [];
    if (file === undefined || others.length > 0) return;
    push(named ? inFull : inPart, file, i);
  });
  const pairs = new Map<number, number>();
  for (const [file, sidecars] of new Map([...inPart, ...inFull])) {
    const [sidecar, ...others] = sidecars;
    if (sidecar !== undefined && others.length === 0) pairs.set(file, sidecar);
  }
  return pairs;
}

export class UploadQueue<F> {
  private entries: readonly UploadEntry<F>[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly running = new Map<string, AbortController>();
  private emitTimer: ReturnType<typeof setTimeout> | undefined;
  private batches = 0;
  /** Keys entries: they only have to differ within the queue. */
  private added = 0;

  constructor(
    private readonly api: UploadsApi,
    private readonly platform: UploadPlatform<F>,
    private readonly fileConcurrency = FILE_CONCURRENCY,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): readonly UploadEntry<F>[] => this.entries;

  add(album: UploadDestination, files: F[]): void {
    const batch = ++this.batches;
    const described = files.map((file) => ({
      file,
      ...this.platform.describe(file),
    }));
    const motionOf = this.platform.contentIdentifier
      ? livePhotoCandidates(described)
      : new Map<number, number>();
    const videos = new Set(motionOf.values());
    const { sidecars } = this.platform;
    const isSidecar = (name: string) => sidecars?.is(name) ?? false;
    const sidecarOf = sidecarsOf(described, isSidecar, videos);
    const sidecarFor = (i: number | undefined) => {
      const sidecar = described[sidecarOf.get(i ?? -1) ?? -1]?.file;
      return sidecar === undefined ? {} : { sidecar };
    };
    const paired = new Set(sidecarOf.values());
    const added = described.flatMap(
      ({ file, name, size, motion: picked }, i): UploadEntry<F>[] => {
        // Goes with its still, or is read for its file's date.
        if (videos.has(i) || paired.has(i)) return [];
        const video = described[motionOf.get(i) ?? -1];
        const motion = video
          ? {
              file: video.file,
              name: video.name,
              size: video.size,
              ...sidecarFor(motionOf.get(i)),
            }
          : this.pickedMotion({ name, size }, picked);
        const uploadable = isUploadable(name) && size > 0;
        return [
          {
            key: String(++this.added),
            batch,
            album,
            file,
            name,
            size: size + (motion?.size ?? 0),
            ...(motion ? { motion } : {}),
            ...sidecarFor(i),
            loaded: 0,
            phase: uploadable ? 'queued' : 'failed',
            ...(uploadable
              ? {}
              : {
                  error: isSidecar(name)
                    ? UNMATCHED_SIDECAR
                    : unsupportedReason(size),
                }),
          },
        ];
      },
    );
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

  private find(key: string): UploadEntry<F> | undefined {
    return this.entries.find((entry) => entry.key === key);
  }

  private update(
    key: string,
    patch: Partial<UploadEntry<F>>,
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
    while (this.running.size < this.fileConcurrency) {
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

  private async send(
    entry: UploadEntry<F>,
    signal: AbortSignal,
  ): Promise<void> {
    const { key } = entry;
    const { platform } = this;
    const { size, lastModified } = platform.describe(entry.file);
    const whole = { start: 0, end: size };
    let uploadId: string | undefined;
    let s3UploadId: string | undefined;
    /** Progress through the file, after `before` bytes of its video. */
    const progressAfter = (before: number) => (loaded: number) =>
      this.update(key, { loaded: before + loaded }, { progressOnly: true });
    try {
      const motion =
        entry.motion && (await this.isLivePhoto(entry.file, entry.motion.file))
          ? entry.motion
          : undefined;
      // Canceled while reading: the video mustn't go up on its own.
      throwIfAborted(signal);
      if (entry.motion?.picked && !motion) {
        // It was never a file of its own, so the still goes up alone.
        this.update(key, { motion: undefined, size });
      } else if (entry.motion && !motion) this.unpair(key);
      // As it is now: unpairing can take its sidecar. A Live Photo's video was taken with its still.
      const sidecar = (this.find(key) ?? entry).sidecar ?? motion?.sidecar;
      // An unreadable one is only a date lost: the file still has its own clues.
      const sidecarTakenAt =
        sidecar === undefined
          ? undefined
          : await platform.sidecars?.takenAt(sidecar).catch(() => undefined);
      // A single PUT is signed with the whole file's checksum; parts get theirs as they're signed.
      const checksumCrc64nvme =
        size <= MULTIPART_THRESHOLD_BYTES
          ? await platform.checksum(entry.file, whole, signal)
          : undefined;
      const motionChecksum =
        motion &&
        (await platform.checksum(
          motion.file,
          { start: 0, end: motion.size },
          signal,
        ));
      // Each `start` makes a new upload, so it's only sent again when the service says it didn't
      // make one (429). Sent while the app is hidden, a phone could drop it after it got there.
      await platform.whenVisible(signal);
      const started = await withRetries(
        platform,
        signal,
        () =>
          this.api.start(
            {
              albumId: entry.album?.id,
              fileName: entry.name,
              sizeBytes: size,
              lastModified: lastModified || undefined,
              ...(sidecarTakenAt === undefined ? {} : { sidecarTakenAt }),
              checksumCrc64nvme,
              ...(motion && motionChecksum
                ? {
                    motion: {
                      fileName: motion.name,
                      sizeBytes: motion.size,
                      checksumCrc64nvme: motionChecksum,
                    },
                  }
                : {}),
            },
            entry.album?.part,
          ),
        {
          retryIf: (error) =>
            error instanceof ORPCError && error.status === 429,
        },
      );
      const startedId = started.uploadId;
      uploadId = startedId;
      this.update(key, { uploadId });
      throwIfAborted(signal);

      if (started.mode === 'duplicate') {
        // The album has it already: nothing to send, and `statuses` says it's a duplicate.
        this.update(key, {
          phase: 'uploaded',
          loaded: size + (motion?.size ?? 0),
        });
        return;
      }
      if (motion) {
        const signed = started.motion;
        if (!signed) throw new Error('The Live Photo video was not signed');
        await withRetries(platform, signal, () =>
          platform.put(
            signed.url,
            motion.file,
            { start: 0, end: motion.size },
            signed.headers,
            progressAfter(0),
            signal,
          ),
        );
      }
      const onProgress = progressAfter(motion?.size ?? 0);
      if (started.mode === 'single') {
        const { url, headers } = started;
        await withRetries(platform, signal, () =>
          platform.put(url, entry.file, whole, headers, onProgress, signal),
        );
      } else {
        const { createUrl, createHeaders } = started;
        const created = await withRetries(platform, signal, () =>
          createMultipart(platform, createUrl, createHeaders, signal),
        );
        s3UploadId = created;
        const multipart = { uploadId: startedId, s3UploadId: created };
        const { parts, completeUrl } = await this.sendParts(
          entry.file,
          {
            ...multipart,
            size,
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
                await withRetries(platform, signal, () =>
                  this.api.signParts(startedId, {
                    s3UploadId: created,
                    parts: [],
                  }),
                )
              ).completeUrl;
        await withRetries(platform, signal, () =>
          completeMultipart(platform, url, parts, signal),
        );
      }
      await withRetries(platform, signal, () => this.api.complete(startedId));
      this.update(key, {
        phase: 'uploaded',
        loaded: size + (motion?.size ?? 0),
      });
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

  /** The video picked with a still, if the service would take them together. */
  private pickedMotion(
    still: { name: string; size: number },
    file: F | undefined,
  ): UploadEntry<F>['motion'] {
    if (file === undefined) return undefined;
    const { name, size } = this.platform.describe(file);
    return livePhotoHalf(still) === 'still' &&
      livePhotoHalf({ name, size }) === 'video'
      ? { file, name, size, picked: true }
      : undefined;
  }

  /**
   * Whether a still and a MOV are really a Live Photo: Apple gave both the same content identifier. A
   * file that can't be read isn't one.
   */
  private async isLivePhoto(still: F, video: F): Promise<boolean> {
    const read = (file: F) =>
      this.platform.contentIdentifier?.(file).catch(() => undefined);
    const [stillId, videoId] = await Promise.all([read(still), read(video)]);
    return stillId !== undefined && stillId === videoId;
  }

  /** The tray's entry for a sidecar that lost its file, beside `from`. */
  private unmatchedSidecar(from: UploadEntry<F>, file: F): UploadEntry<F> {
    const { name, size } = this.platform.describe(file);
    return {
      key: String(++this.added),
      batch: from.batch,
      album: from.album,
      file,
      name,
      size,
      loaded: 0,
      phase: 'failed',
      error: UNMATCHED_SIDECAR,
    };
  }

  /**
   * Sends a still and video that turned out not to be a Live Photo as two files. A sidecar goes with
   * neither unless it has one's full name, since it doesn't say which it's about.
   */
  private unpair(key: string): void {
    const entry = this.find(key);
    const motion = entry?.motion;
    if (!entry || !motion) return;
    const { sidecar } = entry;
    const unclear =
      sidecar !== undefined &&
      !namesInFull(this.platform.describe(sidecar).name, entry.name);
    this.entries = this.entries.flatMap((e) =>
      e.key === key
        ? [
            {
              ...e,
              motion: undefined,
              sidecar: unclear ? undefined : sidecar,
              size: e.size - motion.size,
            },
            {
              key: String(++this.added),
              batch: e.batch,
              album: e.album,
              file: motion.file,
              name: motion.name,
              size: motion.size,
              ...(motion.sidecar === undefined
                ? {}
                : { sidecar: motion.sidecar }),
              loaded: 0,
              phase: 'queued' as const,
            },
            ...(unclear ? [this.unmatchedSidecar(e, sidecar)] : []),
          ]
        : [e],
    );
    this.emit();
    this.pump();
  }

  private async sendParts(
    file: F,
    {
      uploadId,
      s3UploadId,
      size,
      partSize,
      partCount,
    }: {
      uploadId: string;
      s3UploadId: string;
      size: number;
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
    const signal = anySignal(outerSignal, controller.signal);
    const { platform } = this;

    const partRange = (partNumber: number): ByteRange => {
      const start = (partNumber - 1) * partSize;
      return { start, end: Math.min(start + partSize, size) };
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
            checksum = await platform.checksum(file, partRange(n), signal);
            checksums.set(n, checksum);
          }
          parts.push({ partNumber: n, checksumCrc64nvme: checksum });
        }
        const signed = await withRetries(platform, signal, () =>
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
        const range = partRange(partNumber);
        const { etag } = await withRetries(
          platform,
          signal,
          async () => {
            try {
              const { url, headers } = await urlFor(partNumber);
              return await platform.put(
                url,
                file,
                range,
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

/** An answer that wasn't 2xx. */
export class HttpError extends Error {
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

type StorageFetch = Pick<UploadPlatform<unknown>, 'fetch'>;

/** A fetch whose failures are HttpError or NetworkError (or the abort), like `put`'s. */
async function request(
  platform: StorageFetch,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<string> {
  let res: Response;
  let body: string;
  try {
    res = await (platform.fetch
      ? platform.fetch(url, { ...init, signal })
      : fetch(url, { ...init, signal }));
    // The connection can still be lost before all of it's here.
    body = await res.text();
  } catch (error) {
    if (signal.aborted) throw abortReason(signal);
    throw new NetworkError(
      error instanceof Error ? error.message : 'Lost connection',
    );
  }
  // CompleteMultipartUpload can fail with a 200 whose body is an <Error>: S3 says to retry it.
  if (!res.ok || body.includes('<Error>')) {
    throw new HttpError(res.ok ? 500 : res.status, xmlValue(body, 'Code'));
  }
  return body;
}

/** Starts a multipart upload on its presigned URL; returns S3's upload ID. */
async function createMultipart(
  platform: StorageFetch,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<string> {
  const body = await request(
    platform,
    url,
    { method: 'POST', headers },
    signal,
  );
  const uploadId = xmlValue(body, 'UploadId');
  if (!uploadId) throw new Error('Storage gave no upload ID');
  return uploadId;
}

async function completeMultipart(
  platform: StorageFetch,
  url: string,
  parts: { partNumber: number; etag: string }[],
  signal: AbortSignal,
): Promise<void> {
  try {
    await request(
      platform,
      url,
      { method: 'POST', body: completeMultipartBody(parts) },
      signal,
    );
  } catch (error) {
    // An earlier try completed it, and its response got lost. If it's really gone, the service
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

/**
 * A range's CRC64NVME, base64, as S3 has it. `read` gives the bytes from `start` up to `end`; it's
 * asked for a chunk at a time, so a part is never in memory whole and others get a turn between
 * chunks.
 */
export async function crc64nvme(
  size: number,
  read: (start: number, end: number) => Promise<Uint8Array>,
  signal: AbortSignal,
): Promise<string> {
  const crc = new Crc64Nvme();
  for (let start = 0; start < size; start += CHECKSUM_CHUNK_BYTES) {
    throwIfAborted(signal);
    crc.update(await read(start, Math.min(start + CHECKSUM_CHUNK_BYTES, size)));
  }
  const digest = await crc.digest();
  let binary = '';
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function withRetries<T>(
  platform: Pick<UploadPlatform<unknown>, 'isHidden' | 'whenVisible'>,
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
    const hiddenAtStart = platform.isHidden();
    try {
      return await attempt();
    } catch (error) {
      if (signal.aborted || !retryIf(error)) throw error;
      // A phone that hid the app dropped the request: that's not the request's fault.
      if (!hiddenAtStart && !platform.isHidden()) failures++;
      if (failures >= MAX_ATTEMPTS) throw error;
      await platform.whenVisible(signal);
      await sleep(Math.min(1000 * 2 ** failures, 30_000), signal);
    }
  }
}

function isRetryable(error: unknown, retryForbidden: boolean): boolean {
  if (error instanceof NetworkError) return true;
  if (error instanceof ORPCError) {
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

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', stop, { once: true });
  });
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortReason(signal);
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error('Canceled');
}

/** A signal that aborts when either does. */
function anySignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  const controller = new AbortController();
  for (const signal of [a, b]) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  return controller.signal;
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
  unsupported_file: 'Not a supported photo or video',
  empty_file: 'The file is empty',
  too_large: 'Too big (16 GB at most)',
  too_many_uploads: 'Too many uploads at once; retry in a bit',
  bad_checksum: "Couldn't read the file",
  not_started: "Storage didn't start it",
  bad_upload: "Storage didn't start it",
  not_found: "It's gone, or isn't shared with you",
  not_uploading: 'The upload was stopped',
  UNAUTHORIZED: 'Signed out',
};

function describeError(error: unknown): string {
  if (error instanceof ORPCError) {
    if (error.status === 403) return "You can't upload here";
    return ERROR_MESSAGES[error.code] ?? 'Upload failed';
  }
  if (error instanceof NetworkError) return error.message;
  if (error instanceof HttpError) {
    return error.status === 403
      ? 'Storage refused it'
      : `Upload failed (${error.status})`;
  }
  return 'Upload failed';
}

const UNMATCHED_SIDECAR = 'No single photo or video with this name';

function unsupportedReason(size: number): string {
  return size === 0
    ? 'The file is empty'
    : (ERROR_MESSAGES.unsupported_file ?? '');
}
