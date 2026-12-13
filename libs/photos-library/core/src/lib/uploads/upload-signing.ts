// Only imports aws4fetch, so its spec can run this file on Node's type stripping.
import { AwsV4Signer } from 'aws4fetch';

/**
 * Where browsers upload to: the incoming bucket at the S3 store's public endpoint, on presigned
 * URLs, so files never pass through the service. The browser makes every request, a multipart
 * upload's create, complete and abort included; the service only signs them, then moves each
 * finished upload into the originals bucket (the incoming bucket expires what it doesn't).
 */
export type UploadStorageConfig = {
  /** The S3 endpoint browsers upload to (S3_PUBLIC_ENDPOINT). */
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

/** A presigned upload URL lasts this long; parts are signed as they're needed. */
export const UPLOAD_URL_TTL_SECONDS = 60 * 60;

/**
 * A request the browser makes for an upload. Every header listed is signed, so the browser has to
 * send exactly those, and Garage refuses a body whose length isn't the signed `Content-Length`.
 *
 * Every byte comes with a CRC64NVME the browser computed: a single PUT's covers the file, and a
 * multipart upload is created as a `FULL_OBJECT` CRC64NVME one whose parts each carry their own.
 * Garage refuses a body that doesn't match its checksum, and combines the parts' into the whole
 * file's, which promoting it reads back to find duplicates. (Garage won't compute one itself:
 * without a value, a PUT stores no checksum, and a part of a checksummed upload is refused.)
 */
export type UploadRequest =
  /** A whole file in one PUT. */
  | {
      kind: 'put';
      contentType: string;
      sizeBytes: number;
      checksumCrc64nvme: string;
    }
  /** POST ?uploads, which answers with S3's upload ID. */
  | { kind: 'create'; contentType: string }
  /** PUT one part (1-based) of `sizeBytes`. */
  | {
      kind: 'part';
      uploadId: string;
      partNumber: number;
      sizeBytes: number;
      checksumCrc64nvme: string;
    }
  /** POST ?uploadId with the parts' XML (the body isn't signed). */
  | { kind: 'complete'; uploadId: string }
  /** DELETE ?uploadId. */
  | { kind: 'abort'; uploadId: string };

/**
 * A presigned request: its URL, and the headers the browser has to send with it. `Content-Length`
 * is signed too, but left out: browsers set it themselves, and refuse to be told it.
 */
export type SignedUpload = { url: string; headers: Record<string, string> };

export async function presignUpload(
  config: UploadStorageConfig,
  key: string,
  request: UploadRequest,
  now = Date.now(),
): Promise<SignedUpload> {
  const url = new URL(
    `${config.endpoint}/${encodePathSegment(config.bucket)}/${encodeKey(key)}`,
  );
  const { method, headers, query } = describe(request);
  for (const [name, value] of Object.entries(query)) {
    url.searchParams.set(name, value);
  }
  const signed = await signUrl(url, {
    ...config,
    method,
    headers,
    datetime: amzDatetime(now),
    expiresSeconds: UPLOAD_URL_TTL_SECONDS,
  });
  const { 'content-length': _length, ...toSend } = headers;
  return { url: signed, headers: toSend };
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
          'x-amz-checksum-crc64nvme': request.checksumCrc64nvme,
        },
        query: {},
      };
    case 'create':
      return {
        method: 'POST',
        headers: {
          'content-type': request.contentType,
          'x-amz-checksum-algorithm': 'CRC64NVME',
          'x-amz-checksum-type': 'FULL_OBJECT',
        },
        query: { uploads: '' },
      };
    case 'part':
      return {
        method: 'PUT',
        headers: {
          'content-length': String(request.sizeBytes),
          'x-amz-checksum-crc64nvme': request.checksumCrc64nvme,
        },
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

/**
 * Presigns a request for `url`, valid for `expiresSeconds` from `datetime`: a GET, or with `method`
 * and `headers` an upload whose request must send exactly those headers (every one is signed,
 * `Content-Length` and `Content-Type` included).
 */
export async function signUrl(
  url: URL,
  {
    region,
    accessKeyId,
    secretAccessKey,
    datetime,
    expiresSeconds,
    cache,
    method = 'GET',
    headers,
  }: {
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    /** ISO 8601 basic format, e.g. 20130524T000000Z. */
    datetime: string;
    expiresSeconds: number;
    cache?: Map<string, ArrayBuffer>;
    method?: 'GET' | 'PUT' | 'POST' | 'DELETE';
    headers?: Record<string, string>;
  },
): Promise<string> {
  const unsigned = new URL(url);
  unsigned.searchParams.set('X-Amz-Expires', String(expiresSeconds));
  const signer = new AwsV4Signer({
    method,
    url: unsigned.toString(),
    headers,
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region,
    datetime,
    signQuery: true,
    // aws4fetch leaves Content-Length and Content-Type out unless told otherwise.
    allHeaders: true,
    cache,
  });
  const { url: signed } = await signer.sign();
  return signed.toString();
}

export function amzDatetime(at: number): string {
  return new Date(at).toISOString().replace(/[:-]|\.\d{3}/g, '');
}

/**
 * S3's own encoding (RFC 3986: everything but unreserved characters), so the path that's sent is
 * exactly the one that's signed. `encodeURIComponent` leaves `!'()*` alone, and imported album
 * folders have names like "2022-06-12 GRADUATION!".
 */
export function encodePathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function encodeKey(key: string): string {
  return key.split('/').map(encodePathSegment).join('/');
}
