// No Nest decorators or workspace imports, so the spec can run this file on Node's type stripping.
import { createWriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Why an image input can't be embedded, in the contract's shape. */
export type ImageDownloadFailure = {
  error: { code: 'not_found' | 'too_large'; message: string };
};

/** Reads an S3 object, or resolves `undefined` when there's no such object. */
export type GetObject = (object: {
  bucket: string;
  key: string;
}) => Promise<{ body: Readable; sizeBytes: number } | undefined>;

class TooLargeError extends Error {}

/**
 * Downloads an image to `dest`. Returns why it can't be embedded when that's down to the image
 * itself (missing, too big); anything that might work on a retry (S3 unreachable) throws, which
 * fails the job.
 */
export async function downloadImage(
  getObject: GetObject,
  { bucket, key }: { bucket: string; key: string },
  dest: string,
  maxBytes: number,
): Promise<ImageDownloadFailure | undefined> {
  const tooLarge = (): ImageDownloadFailure => ({
    error: {
      code: 'too_large',
      message: `s3://${bucket}/${key} is over ${maxBytes} bytes`,
    },
  });

  const object = await getObject({ bucket, key });
  if (!object) {
    return {
      error: {
        code: 'not_found',
        message: `s3://${bucket}/${key} does not exist`,
      },
    };
  }
  if (object.sizeBytes > maxBytes) {
    object.body.destroy();
    return tooLarge();
  }

  try {
    await pipeline(
      object.body,
      // Counted too, in case the size wasn't reported.
      async function* (source: AsyncIterable<Buffer>) {
        let bytes = 0;
        for await (const chunk of source) {
          bytes += chunk.length;
          if (bytes > maxBytes) throw new TooLargeError();
          yield chunk;
        }
      },
      createWriteStream(dest),
    );
  } catch (error) {
    if (error instanceof TooLargeError) return tooLarge();
    throw error;
  }
  return undefined;
}
