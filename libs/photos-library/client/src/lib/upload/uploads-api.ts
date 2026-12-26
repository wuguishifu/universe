import { ORPCError } from '@orpc/client';

import type { PhotosLibraryService } from '../photos-library-service';

import { NetworkError, type UploadsApi } from './upload-queue';

/**
 * The queue's calls to the service. A request that got no answer is a NetworkError, which the queue
 * retries, except for `start`: that makes a new upload each time, so it's only sent again on a 429.
 */
export function createUploadsApi(
  client: PhotosLibraryService['client'],
): UploadsApi {
  const call = async <T>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } catch (error) {
      if (error instanceof ORPCError) throw error;
      throw new NetworkError(
        error instanceof Error ? error.message : 'Lost connection',
      );
    }
  };
  return {
    start: (body) => call(() => client.uploads.start({ body })),
    signParts: (uploadId, body) =>
      call(() => client.uploads.signParts({ params: { uploadId }, body })),
    complete: (uploadId) =>
      call(async () => {
        await client.uploads.complete({ params: { uploadId } });
      }),
    abort: (uploadId, s3UploadId) =>
      call(() =>
        client.uploads.abort({
          params: { uploadId },
          body: { s3UploadId },
        }),
      ),
  };
}
