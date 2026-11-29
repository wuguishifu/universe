// Only imports ./signing.ts (which only imports aws4fetch), so its spec can run this file on Node's
// type stripping.
import {
  amzDatetime,
  encodeKey,
  encodePathSegment,
  signUrl,
} from './signing.ts';

/**
 * Where browsers upload to: the incoming bucket on Garage's public endpoint, on presigned URLs, so
 * files never pass through Convex. Convex never calls Garage either: the browser makes every
 * request, multipart create, complete and abort included, and Convex only signs them. They're
 * signed with the album's own key (the one that signs its GETs), which can write to the incoming
 * bucket and nowhere else. janktm-service moves each finished upload into the originals bucket
 * (the incoming bucket expires what it doesn't).
 */
export type UploadStorageConfig = {
  /** Garage's public S3 endpoint, e.g. https://s3-public.wuguishifu.dev. */
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

/** A presigned upload URL lasts this long; parts are signed as they're needed. */
export const UPLOAD_URL_TTL_SECONDS = 60 * 60;

export function uploadStorageFromEnv(
  env: Record<string, string | undefined>,
): UploadStorageConfig {
  const read = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set on this deployment`);
    return value;
  };
  return {
    endpoint: read('ALBUM_S3_PUBLIC_ENDPOINT').replace(/\/+$/, ''),
    region: read('ALBUM_S3_REGION'),
    accessKeyId: read('ALBUM_S3_ACCESS_KEY_ID'),
    secretAccessKey: read('ALBUM_S3_SECRET_ACCESS_KEY'),
    bucket: env.ALBUM_S3_UPLOAD_BUCKET || 'janktm-album-incoming',
  };
}

/**
 * A request the browser makes for an upload. Every header listed is signed, so the browser has to
 * send exactly those, and Garage refuses a body whose length isn't the signed `Content-Length`.
 */
export type UploadRequest =
  /** A whole file in one PUT. */
  | { kind: 'put'; contentType: string; sizeBytes: number }
  /** POST ?uploads, which answers with S3's upload ID. */
  | { kind: 'create'; contentType: string }
  /** PUT one part (1-based) of `sizeBytes`. */
  | { kind: 'part'; uploadId: string; partNumber: number; sizeBytes: number }
  /** POST ?uploadId with the parts' XML (the body isn't signed). */
  | { kind: 'complete'; uploadId: string }
  /** DELETE ?uploadId. */
  | { kind: 'abort'; uploadId: string };

export async function presignUpload(
  config: UploadStorageConfig,
  key: string,
  request: UploadRequest,
  now = Date.now(),
): Promise<string> {
  const url = new URL(
    `${config.endpoint}/${encodePathSegment(config.bucket)}/${encodeKey(key)}`,
  );
  const { method, headers, query } = describe(request);
  for (const [name, value] of Object.entries(query)) {
    url.searchParams.set(name, value);
  }
  return await signUrl(url, {
    ...config,
    method,
    headers,
    datetime: amzDatetime(now),
    expiresSeconds: UPLOAD_URL_TTL_SECONDS,
  });
}

function describe(request: UploadRequest): {
  method: 'PUT' | 'POST' | 'DELETE';
  headers: Record<string, string>;
  query: Record<string, string>;
} {
  switch (request.kind) {
    case 'put':
      return {
        method: 'PUT',
        headers: {
          'content-type': request.contentType,
          'content-length': String(request.sizeBytes),
        },
        query: {},
      };
    case 'create':
      return {
        method: 'POST',
        headers: { 'content-type': request.contentType },
        query: { uploads: '' },
      };
    case 'part':
      return {
        method: 'PUT',
        headers: { 'content-length': String(request.sizeBytes) },
        query: {
          partNumber: String(request.partNumber),
          uploadId: request.uploadId,
        },
      };
    case 'complete':
      return {
        method: 'POST',
        headers: {},
        query: { uploadId: request.uploadId },
      };
    case 'abort':
      return {
        method: 'DELETE',
        headers: {},
        query: { uploadId: request.uploadId },
      };
  }
}
