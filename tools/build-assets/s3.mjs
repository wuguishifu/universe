// The build-assets bucket: files builds need that are too big to commit. Builds read them by a
// committed pointer (see fetch.mjs); scripts that make them write them.
//
// Credentials come from the environment when BUILD_ASSETS_S3_BUCKET is set (CI, with a read-only
// key), otherwise from the production S3 secrets via the infisical CLI (a person's machine).

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(join(here, 'config.json'), 'utf8'));
const environment = JSON.parse(
  readFileSync(join(here, '../environment/config.json'), 'utf8'),
);

/** Reads one infisical path's production secrets. */
const infisicalSecrets = (path) => {
  const result = spawnSync(
    'infisical',
    [
      'secrets',
      '--silent',
      '--domain',
      environment.infisicalDomain,
      '--env',
      'prod',
      '--projectId',
      environment.infisicalProjectId,
      '--path',
      `/${path}`,
      '--output',
      'dotenv',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (result.error?.code === 'ENOENT') {
    throw new Error('the infisical CLI is not installed');
  }
  if (result.status !== 0) {
    throw new Error(
      `infisical couldn't read /${path} (run \`nx auth environment\` to sign in): ${result.stderr.trim()}`,
    );
  }
  const secrets = {};
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) secrets[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return secrets;
};

/** Where the bucket is and how to reach it: `{ bucket, client, source }`. */
export const buildAssets = () => {
  const env = process.env;
  let settings;
  let source;
  if (env.BUILD_ASSETS_S3_BUCKET) {
    source = 'environment';
    settings = {
      bucket: env.BUILD_ASSETS_S3_BUCKET,
      endpoint: env.BUILD_ASSETS_S3_ENDPOINT,
      region: env.BUILD_ASSETS_S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    };
  } else {
    source = 'infisical';
    const secrets = infisicalSecrets(config.secretsPath);
    settings = {
      bucket: config.bucket,
      endpoint: secrets.S3_ENDPOINT,
      region: secrets.S3_REGION,
      accessKeyId: secrets.S3_ACCESS_KEY_ID,
      secretAccessKey: secrets.S3_SECRET_ACCESS_KEY,
    };
  }
  const missing = Object.entries(settings)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length > 0) {
    throw new Error(
      `missing build-assets S3 settings from ${source}: ${missing.join(', ')}`,
    );
  }
  const client = new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    // Garage serves buckets by path, not by subdomain.
    forcePathStyle: true,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    // Garage fails the SDK's default checksums on some objects; fetch.mjs checks a SHA-256 instead.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return { bucket: settings.bucket, client, source };
};

export const getObject = async ({ bucket, client }, key) => {
  const response = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key }),
  );
  return Buffer.from(await response.Body.transformToByteArray());
};

export const putObject = async ({ bucket, client }, key, body, contentType) => {
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
};
