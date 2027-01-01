import { Directory, File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import {
  HttpError,
  NetworkError,
  type UploadPlatform,
} from '@libs/photos-library-client';

import { FileRanges } from '../../../modules/file-ranges';

/** A file the picker copied into the app's cache, to upload. A Live Photo is its still. */
export type PickedFile = {
  uri: string;
  name: string;
  size: number;
  /** A Live Photo's video. */
  motion?: PickedFile;
};

/** A big file's parts are copied here one at a time, since an upload task sends whole files. */
const partsDirectory = new Directory(Paths.cache, 'upload-parts');
let parts = 0;

/**
 * The upload queue on the phone. Checksums, part copies and Live Photo IDs are native (`FileRanges`), off the JS
 * thread. PUTs are upload tasks on a background URL session, so one that's going keeps going for a
 * while after the app is left (the queue starts the next only once it's back).
 */
export const nativeUploads: UploadPlatform<PickedFile> = {
  describe: ({ name, size, motion }) => ({ name, size, motion }),
  contentIdentifier: async ({ uri }) =>
    (await FileRanges.contentIdentifier(uri)) ?? undefined,
  checksum: (file, { start, end }, signal) => {
    if (signal.aborted) return Promise.reject(abortReason(signal));
    return FileRanges.crc64nvme(file.uri, start, end);
  },
  put: async (url, file, { start, end }, headers, onProgress, signal) => {
    const whole = start === 0 && end === file.size;
    // Not a network failure if this fails, so it isn't retried.
    const part = whole
      ? undefined
      : new File(partsDirectory, `${Date.now()}-${++parts}.part`);
    try {
      if (part) await FileRanges.copyRange(file.uri, start, end, part.uri);
      throwIfAborted(signal);
      return await send(
        new File(part?.uri ?? file.uri),
        url,
        headers,
        end - start,
        onProgress,
        signal,
      );
    } finally {
      if (part?.exists) part.delete();
    }
  },
  isHidden: () => AppState.currentState !== 'active',
  whenVisible: (signal) =>
    new Promise((resolve, reject) => {
      // Canceled before this started listening: its abort event has already gone.
      if (signal.aborted) return reject(abortReason(signal));
      if (AppState.currentState === 'active') return resolve();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') return;
        subscription.remove();
        signal.removeEventListener('abort', stop);
        resolve();
      });
      const stop = () => {
        subscription.remove();
        reject(abortReason(signal));
      };
      signal.addEventListener('abort', stop);
    }),
};

/** One PUT of a whole file. Failures are HttpError or NetworkError, for the queue to retry. */
async function send(
  file: File,
  url: string,
  headers: Record<string, string>,
  size: number,
  onProgress: (loaded: number) => void,
  signal: AbortSignal,
): Promise<{ etag: string | null }> {
  let result;
  try {
    onProgress(0);
    result = await file.upload(url, {
      httpMethod: 'PUT',
      headers,
      signal,
      onProgress: ({ bytesSent }) => onProgress(bytesSent),
    });
  } catch (error) {
    if (signal.aborted) throw abortReason(signal);
    throw new NetworkError(
      error instanceof Error ? error.message : 'Lost connection',
    );
  }
  if (result.status < 200 || result.status >= 300) {
    throw new HttpError(result.status);
  }
  onProgress(size);
  return { etag: header(result.headers, 'etag') };
}

/** Header names come back however the server cased them. */
function header(headers: Record<string, string>, name: string): string | null {
  const found = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === name,
  );
  return found ? found[1] : null;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortReason(signal);
}

/** React Native's AbortSignal may not have a reason. */
function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error('Canceled');
}
