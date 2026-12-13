import type { PhotosLibraryService } from '../photos-library-service';
import { expect, ServiceRequestError } from '../service';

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
      if (error instanceof ServiceRequestError) throw error;
      throw new NetworkError(
        error instanceof Error ? error.message : 'Lost connection',
      );
    }
  };
  return {
    start: (body) =>
      call(async () => expect(await client.uploads.start({ body }), 201)),
    signParts: (uploadId, body) =>
      call(async () =>
        expect(
          await client.uploads.signParts({ params: { uploadId }, body }),
          200,
        ),
      ),
    complete: (uploadId) =>
      call(async () => {
        expect(await client.uploads.complete({ params: { uploadId } }), 204);
      }),
    abort: (uploadId, s3UploadId) =>
      call(async () =>
        expect(
          await client.uploads.abort({
            params: { uploadId },
            body: { s3UploadId },
          }),
          200,
        ),
      ),
  };
}
