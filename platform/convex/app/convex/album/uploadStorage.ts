// Only imports aws4fetch (and ./signing.ts), so its spec can run this file on Node's type stripping.
import { AwsClient } from 'aws4fetch';

import {
  amzDatetime,
  encodeKey,
  encodePathSegment,
  signUrl,
} from './signing.ts';

/**
 * Where browsers upload to: presigned PUTs into the incoming bucket on Garage's public endpoint,
 * so files never pass through Convex. They're signed with the album's own key (the one that signs
 * its GETs), which can write to the incoming bucket and nowhere else. janktm-service moves each
 * finished upload into the originals bucket (the incoming bucket expires what it doesn't).
 * Multipart uploads are started, completed and aborted from Convex's actions, with the same key.
 */
export type UploadStorageConfig = {
  /** Garage's public S3 endpoint, e.g. https://s3-public.wuguishifu.dev, which browsers PUT to. */
  endpoint: string;
  /**
   * Where Convex's own requests (multipart create, complete, abort) go: the public endpoint, unless
   * Convex reaches Garage another way (locally, across the Docker network).
   */
  apiEndpoint: string;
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
  const endpoint = read('ALBUM_S3_PUBLIC_ENDPOINT').replace(/\/+$/, '');
  return {
    endpoint,
    apiEndpoint:
      env.ALBUM_S3_UPLOAD_API_ENDPOINT?.replace(/\/+$/, '') || endpoint,
    region: read('ALBUM_S3_REGION'),
    accessKeyId: read('ALBUM_S3_ACCESS_KEY_ID'),
    secretAccessKey: read('ALBUM_S3_SECRET_ACCESS_KEY'),
    bucket: env.ALBUM_S3_UPLOAD_BUCKET || 'janktm-album-incoming',
  };
}

function objectUrl(
  config: UploadStorageConfig,
  key: string,
  endpoint = config.endpoint,
): URL {
  return new URL(
    `${endpoint}/${encodePathSegment(config.bucket)}/${encodeKey(key)}`,
  );
}

/**
 * A presigned PUT of `key`, or of one part of a multipart upload. The browser has to send exactly
 * `headers`: Garage refuses a body whose length isn't the signed `Content-Length`.
 */
export async function presignUpload(
  config: UploadStorageConfig,
  {
    key,
    headers,
    part,
    now = Date.now(),
  }: {
    key: string;
    headers: Record<string, string>;
    part?: { uploadId: string; partNumber: number };
    now?: number;
  },
): Promise<string> {
  const url = objectUrl(config, key);
  if (part) {
    url.searchParams.set('partNumber', String(part.partNumber));
    url.searchParams.set('uploadId', part.uploadId);
  }
  return await signUrl(url, {
    ...config,
    method: 'PUT',
    headers,
    datetime: amzDatetime(now),
    expiresSeconds: UPLOAD_URL_TTL_SECONDS,
  });
}

function client(config: UploadStorageConfig): AwsClient {
  return new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: config.region,
    retries: 2,
  });
}

/** An S3 error response's code, else its status. */
export class StorageError extends Error {
  readonly step: string;
  readonly status: number;
  readonly code: string | undefined;

  constructor(step: string, status: number, code: string | undefined) {
    super(`${step}: ${status}${code ? ` ${code}` : ''}`);
    this.step = step;
    this.status = status;
    this.code = code;
  }
}

async function send(
  step: string,
  config: UploadStorageConfig,
  url: URL,
  init: RequestInit,
): Promise<string> {
  const res = await client(config).fetch(url.toString(), init);
  const body = await res.text();
  // CompleteMultipartUpload can fail with a 200 whose body is an <Error>.
  if (!res.ok || body.includes('<Error>')) {
    throw new StorageError(step, res.status, xmlValue(body, 'Code'));
  }
  return body;
}

/** Starts a multipart upload of `key`; returns S3's upload ID. */
export async function createMultipartUpload(
  config: UploadStorageConfig,
  key: string,
  contentType: string,
): Promise<string> {
  const url = objectUrl(config, key, config.apiEndpoint);
  url.searchParams.set('uploads', '');
  const body = await send('create multipart upload', config, url, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
  });
  const uploadId = xmlValue(body, 'UploadId');
  if (!uploadId)
    throw new StorageError('create multipart upload', 200, 'NoUploadId');
  return uploadId;
}

export async function completeMultipartUpload(
  config: UploadStorageConfig,
  key: string,
  uploadId: string,
  parts: { partNumber: number; etag: string }[],
): Promise<void> {
  const url = objectUrl(config, key, config.apiEndpoint);
  url.searchParams.set('uploadId', uploadId);
  await send('complete multipart upload', config, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/xml' },
    body: completeMultipartBody(parts),
  });
}

export async function abortMultipartUpload(
  config: UploadStorageConfig,
  key: string,
  uploadId: string,
): Promise<void> {
  const url = objectUrl(config, key, config.apiEndpoint);
  url.searchParams.set('uploadId', uploadId);
  await send('abort multipart upload', config, url, { method: 'DELETE' });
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

export function xmlValue(xml: string, tag: string): string | undefined {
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
