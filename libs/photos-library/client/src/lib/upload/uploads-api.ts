import { ORPCError } from '@orpc/client';

import type {
  StartedUpload,
  StartUploadBody,
} from '@libs/photos-library-contracts';

import type { PhotosLibraryService } from '../photos-library-service';

import { NetworkError, type UploadsApi } from './upload-queue';

/** Starts an upload into a part of an album, by the part's ID, on a route of the app's own. */
export type StartPartUpload = (
  part: string,
  body: Omit<StartUploadBody, 'albumId'>,
) => Promise<StartedUpload>;

/**
 * The queue's calls to the service. A request that got no answer is a NetworkError, which the queue
 * retries, except for `start`: that makes a new upload each time, so it's only sent again on a 429.
 * An app whose albums have parts passes `startInPart`, for files that go into one.
 */
export function createUploadsApi(
  client: PhotosLibraryService['client'],
  startInPart?: StartPartUpload,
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
    start: ({ albumId, ...body }, part) =>
      call(() => {
        if (part === undefined) {
          return client.uploads.start({ body: { albumId, ...body } });
        }
        if (!startInPart) throw new Error("This app's albums have no parts");
        return startInPart(part, body);
      }),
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
