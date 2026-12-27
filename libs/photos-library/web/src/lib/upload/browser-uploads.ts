import {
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

/** The file input's `accept`: what `isUploadable` takes, and XMP sidecars for their dates. */
export const UPLOAD_ACCEPT = 'image/*,video/*,.heic,.heif,.mov,.mp4,.xmp';

/** The upload queue in a browser: `File`s, sent with XHR, paused while the page is hidden. */
export const browserUploads: UploadPlatform<File> = {
  describe: (file) => ({
    name: file.name,
    size: file.size,
    lastModified: file.lastModified,
  }),
  checksum: (file, { start, end }, signal) =>
    crc64nvme(
      end - start,
      async (from, to) =>
        new Uint8Array(
          await file.slice(start + from, start + to).arrayBuffer(),
        ),
      signal,
    ),
  put: (url, file, { start, end }, headers, onProgress, signal) =>
    put(url, file.slice(start, end), headers, onProgress, signal),
  sidecars: {
    is: isSidecar,
    takenAt: async (file) => readSidecarDate(await file.text()),
  },
  isHidden: () => document.hidden,
  whenVisible,
  // So a Live Photo's HEIC and MOV go up as one.
  contentIdentifier: (file) =>
    readContentIdentifier(
      file,
      async (start, end) =>
        new Uint8Array(await file.slice(start, end + 1).arrayBuffer()),
    ),
};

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

function whenVisible(signal: AbortSignal): Promise<void> {
  // Canceled before this started listening: its abort event has already gone.
  if (signal.aborted) return Promise.reject(signal.reason);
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
