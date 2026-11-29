#!/usr/bin/env node
// Checks the public upload path into Garage end to end, the way janktm-web and Convex will use it:
// Traefik's public router and read timeout, the incoming bucket's CORS rules, and what the album's key
// can and can't do. Browser requests are imitated with an Origin header. Node can read every response
// header, so the script checks Access-Control-Expose-Headers itself.
//
// Run it off Tailscale, so s3-public resolves to your public IP and goes through websecure-public.
//
// Usage: node tools/scripts/s3/upload-check.mjs [--slow] [--slow-seconds=90] [--browser]
//   --slow     also PUT one object slowly for longer than Traefik's 60s default read timeout
//   --browser  print a presigned PUT and a snippet to paste into the devtools console on an allowed origin
//
// Reads these from the environment first, then from ENV_FILE (default tools/scripts/s3/.env.local). The
// ALBUM_S3_* names are the ones the Convex deployment will use.
//   ALBUM_S3_ACCESS_KEY_ID, ALBUM_S3_SECRET_ACCESS_KEY   the album's Convex key (required)
//   ALBUM_S3_PUBLIC_ENDPOINT    default https://s3-public.wuguishifu.dev
//   ALBUM_S3_REGION             default S3_REGION, then garage
//   ALBUM_S3_UPLOAD_BUCKET      default janktm-album-incoming
//   UPLOAD_CHECK_ORIGINS        default https://janktm.com,http://localhost:4203
//   UPLOAD_CHECK_LOCKED_BUCKET  a bucket the public router must not let writes into, default janktm-album
//   S3_ENDPOINT                 the private endpoint, only used to warn when it's reachable (on Tailscale)
//
// Everything it writes goes under __upload-check/<run>/ and is deleted at the end, except the --browser object.
import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const { values: flags } = parseArgs({
  options: {
    slow: { type: 'boolean', default: false },
    'slow-seconds': { type: 'string', default: '90' },
    browser: { type: 'boolean', default: false },
  },
});

// MARK: config

const envFile =
  process.env.ENV_FILE ??
  join(dirname(fileURLToPath(import.meta.url)), '.env.local');
// Doesn't override variables already set in the shell.
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const missing = ['ALBUM_S3_ACCESS_KEY_ID', 'ALBUM_S3_SECRET_ACCESS_KEY'].filter(
  (name) => !env[name],
);
if (missing.length > 0) {
  console.error(
    `missing ${missing.join(', ')} (set them in the shell or in ${envFile})`,
  );
  process.exit(1);
}

const endpoint = (
  env.ALBUM_S3_PUBLIC_ENDPOINT ?? 'https://s3-public.wuguishifu.dev'
).replace(/\/+$/, '');
const region = env.ALBUM_S3_REGION ?? env.S3_REGION ?? 'garage';
const bucket = env.ALBUM_S3_UPLOAD_BUCKET ?? 'janktm-album-incoming';
const lockedBucket = env.UPLOAD_CHECK_LOCKED_BUCKET ?? 'janktm-album';
const origins = (
  env.UPLOAD_CHECK_ORIGINS ?? 'https://janktm.com,http://localhost:4203'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const origin = origins[0];
const disallowedOrigin = 'https://not-janktm.example';
const slowSeconds = Number(flags['slow-seconds']);
if (!Number.isFinite(slowSeconds) || slowSeconds <= 0) {
  console.error(`--slow-seconds must be a positive number`);
  process.exit(1);
}

const s3 = new S3Client({
  endpoint,
  region,
  forcePathStyle: true,
  credentials: {
    accessKeyId: env.ALBUM_S3_ACCESS_KEY_ID,
    secretAccessKey: env.ALBUM_S3_SECRET_ACCESS_KEY,
  },
  // Garage quirks (see @libs/nest-s3): no SDK checksums on requests or responses.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

const run = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
const prefix = `__upload-check/${run}`;
/** Keys this run wrote, deleted at the end. */
const created = new Set();

console.log(`endpoint ${endpoint}, bucket ${bucket}, run ${prefix}\n`);

// MARK: helpers

const results = [];
const ICONS = { pass: '✓', warn: '!', fail: '✗', skip: '-' };

function report(status, name, detail) {
  results.push(status);
  console.log(`${ICONS[status]} ${name}${detail ? `: ${detail}` : ''}`);
}

/** Runs a check. It passes unless it throws (fail) or returns { status: 'warn' | 'skip' }. */
async function check(name, fn) {
  try {
    const result = await fn();
    report(result?.status ?? 'pass', name, result?.detail);
  } catch (error) {
    report(
      'fail',
      name,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** A presigned URL for `command`, signing `signHeaders` too so the request has to match them. */
function sign(command, signHeaders = [], expiresIn = 600) {
  return getSignedUrl(s3, command, {
    expiresIn,
    signableHeaders: new Set(signHeaders),
  });
}

/** "403 AccessDenied", or the status and the start of a non-S3 body. */
function describe(res, body) {
  const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1];
  const text = code ?? body.trim().slice(0, 80);
  return `${res.status}${text ? ` ${text}` : ''}`;
}

/** Traefik's own 404 (no router matched), as opposed to one of Garage's XML errors. */
function isTraefik404(res, body) {
  return res.status === 404 && /404 page not found/.test(body);
}

/** Problems with the CORS headers a browser at `origin` would need to read an ETag from `res`. */
function corsProblems(res, requestOrigin, { etag = true } = {}) {
  const problems = [];
  const allowOrigin = res.headers.get('access-control-allow-origin');
  if (allowOrigin !== requestOrigin && allowOrigin !== '*') {
    problems.push(`Access-Control-Allow-Origin is ${allowOrigin ?? 'missing'}`);
  }
  if (etag) {
    if (!res.headers.get('etag')) problems.push('no ETag');
    const exposed = (res.headers.get('access-control-expose-headers') ?? '')
      .split(',')
      .map((header) => header.trim().toLowerCase());
    if (!exposed.includes('etag') && !exposed.includes('*')) {
      problems.push(
        `ETag isn't in Access-Control-Expose-Headers (${res.headers.get('access-control-expose-headers') ?? 'missing'}), so the browser can't read it`,
      );
    }
  }
  return problems;
}

/** An Error for a failed SDK call (the "Convex side": create, complete, abort, delete). */
function sdkFailure(step, error) {
  const status = error?.$metadata?.httpStatusCode;
  const hint =
    status === 404 && !/^NoSuch/.test(error?.name ?? '')
      ? ', probably Traefik not routing this method to Garage'
      : '';
  return new Error(
    `${step}: ${error?.name ?? error}${status ? ` (HTTP ${status})` : ''}${hint}`,
  );
}

async function send(step, command) {
  try {
    return await s3.send(command);
  } catch (error) {
    throw sdkFailure(step, error);
  }
}

function isPrivateAddress(address) {
  const [a, b] = address.split('.').map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b < 128) // Tailscale's CGNAT range
  );
}

// MARK: checks

await check('public path, not Tailscale', async () => {
  const host = new URL(endpoint).hostname;
  const { address } = await lookup(host, { family: 4 });
  if (isPrivateAddress(address)) {
    return {
      status: 'warn',
      detail: `${host} resolves to ${address}, so this isn't going over the internet`,
    };
  }
  const privateEndpoint = env.S3_ENDPOINT;
  if (
    privateEndpoint &&
    new URL(privateEndpoint).hostname !== host &&
    !/localhost|127\.0\.0\.1/.test(privateEndpoint)
  ) {
    const reachable = await fetch(privateEndpoint, {
      signal: AbortSignal.timeout(3000),
    }).then(
      () => true,
      () => false,
    );
    if (reachable) {
      return {
        status: 'warn',
        detail: `${host} is ${address}, but ${privateEndpoint} answered, so you're probably still on Tailscale`,
      };
    }
  }
  return { detail: `${host} is ${address}` };
});

for (const allowed of origins) {
  await check(`CORS preflight from ${allowed}`, async () => {
    const res = await fetch(`${endpoint}/${bucket}/${prefix}/preflight.bin`, {
      method: 'OPTIONS',
      headers: {
        Origin: allowed,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    const body = await res.text();
    if (isTraefik404(res, body)) {
      throw new Error(
        "404 from Traefik: the public router doesn't allow OPTIONS here",
      );
    }
    if (!res.ok) throw new Error(describe(res, body));
    const problems = corsProblems(res, allowed, { etag: false });
    // PUT files and parts; POST creates and completes multipart uploads; DELETE aborts one.
    const methods = res.headers.get('access-control-allow-methods') ?? '';
    const missing = ['PUT', 'POST', 'DELETE'].filter(
      (method) => !new RegExp(`\\b${method}\\b|\\*`, 'i').test(methods),
    );
    if (missing.length > 0) {
      problems.push(
        `Access-Control-Allow-Methods is ${methods || 'missing'} (needs ${missing.join(', ')})`,
      );
    }
    const headers = res.headers.get('access-control-allow-headers') ?? '';
    if (!/content-type|\*/i.test(headers)) {
      problems.push(`Access-Control-Allow-Headers is ${headers || 'missing'}`);
    }
    if (problems.length > 0) throw new Error(problems.join('; '));
    return { detail: `${res.status}` };
  });
}

await check(`CORS preflight from ${disallowedOrigin} is refused`, async () => {
  const res = await fetch(`${endpoint}/${bucket}/${prefix}/preflight.bin`, {
    method: 'OPTIONS',
    headers: {
      Origin: disallowedOrigin,
      'Access-Control-Request-Method': 'PUT',
    },
  });
  const body = await res.text();
  // Browsers fail any preflight that isn't 2xx, whatever its headers say. Garage puts
  // `Access-Control-Allow-Origin: *` on all its errors, including this 403.
  if (!res.ok) return { detail: describe(res, body) };
  const allowOrigin = res.headers.get('access-control-allow-origin');
  if (allowOrigin === disallowedOrigin || allowOrigin === '*') {
    throw new Error(
      `${res.status} with Access-Control-Allow-Origin: ${allowOrigin}`,
    );
  }
  return { detail: `${res.status}, no Access-Control-Allow-Origin` };
});

const singleKey = `${prefix}/single.bin`;
await check(`single presigned PUT from ${origin}`, async () => {
  const body = randomBytes(64 * 1024);
  const url = await sign(
    new PutObjectCommand({
      Bucket: bucket,
      Key: singleKey,
      ContentType: 'application/octet-stream',
      ContentLength: body.length,
    }),
    ['content-type', 'content-length'],
  );
  const res = await fetch(url, {
    method: 'PUT',
    headers: { Origin: origin, 'Content-Type': 'application/octet-stream' },
    body,
  });
  const text = await res.text();
  if (isTraefik404(res, text)) {
    throw new Error(
      "404 from Traefik: the public router doesn't allow PUT here",
    );
  }
  if (!res.ok) throw new Error(describe(res, text));
  created.add(singleKey);
  const problems = corsProblems(res, origin);
  if (problems.length > 0) throw new Error(problems.join('; '));
  return { detail: `64 KiB, ETag ${res.headers.get('etag')}` };
});

await check('signed Content-Length is enforced', async () => {
  const key = `${prefix}/wrong-size.bin`;
  const url = await sign(
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentLength: 1024 }),
    ['content-length'],
  );
  const res = await fetch(url, {
    method: 'PUT',
    headers: { Origin: origin },
    body: randomBytes(2048),
  });
  const text = await res.text();
  if (res.ok) {
    created.add(key);
    return {
      status: 'warn',
      detail:
        'Garage took 2048 bytes on a URL signed for 1024, so janktm-service has to check sizes itself',
    };
  }
  if (res.status !== 403) {
    throw new Error(`expected 403, got ${describe(res, text)}`);
  }
  return { detail: describe(res, text) };
});

await check(`the key can't read ${bucket}`, async () => {
  if (!created.has(singleKey)) {
    return { status: 'skip', detail: 'the single PUT failed' };
  }
  const url = await sign(
    new GetObjectCommand({ Bucket: bucket, Key: singleKey }),
  );
  const res = await fetch(url);
  const text = await res.text();
  if (res.ok) {
    return {
      status: 'warn',
      detail: `it can read ${bucket}; fine if you meant to grant --read`,
    };
  }
  if (res.status !== 403)
    throw new Error(`expected 403, got ${describe(res, text)}`);
  return { detail: describe(res, text) };
});

// Multipart uploads go like janktm-web sends them: the browser makes every request, on URLs Convex
// presigned, so each one has to get through the public router and CORS.

/** A presigned request from `origin`, failing on an error status, an <Error> body, or bad CORS. */
async function browserRequest(
  step,
  command,
  init,
  { signHeaders = [], etag = false } = {},
) {
  const url = await sign(command, signHeaders);
  const res = await fetch(url, {
    ...init,
    headers: { Origin: origin, ...init.headers },
  });
  const text = await res.text();
  if (isTraefik404(res, text)) {
    throw new Error(
      `${step}: 404 from Traefik, the public router doesn't allow ${init.method} here`,
    );
  }
  // CompleteMultipartUpload can fail with a 200 whose body is an <Error>.
  if (!res.ok || text.includes('<Error>')) {
    throw new Error(`${step}: ${describe(res, text)}`);
  }
  const problems = corsProblems(res, origin, { etag });
  if (problems.length > 0) throw new Error(`${step}: ${problems.join('; ')}`);
  return { res, text };
}

async function createMultipart(key) {
  const { text } = await browserRequest(
    'create (POST ?uploads)',
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      ContentType: 'application/octet-stream',
    }),
    { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' } },
    { signHeaders: ['content-type'] },
  );
  const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(text)?.[1];
  if (!uploadId) throw new Error('create (POST ?uploads): no <UploadId>');
  return uploadId;
}

function abortMultipart(key, uploadId) {
  return browserRequest(
    'abort (DELETE ?uploadId)',
    new AbortMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
    }),
    { method: 'DELETE' },
  );
}

await check(
  'multipart upload from the browser: create, 2 parts, complete',
  async () => {
    const key = `${prefix}/multipart.bin`;
    const uploadId = await createMultipart(key);
    try {
      // Every part but the last has to be at least 5 MiB.
      const parts = [randomBytes(5 * 1024 * 1024), randomBytes(256 * 1024)];
      const uploaded = [];
      for (const [index, part] of parts.entries()) {
        const partNumber = index + 1;
        const { res } = await browserRequest(
          `part ${partNumber}`,
          new UploadPartCommand({
            Bucket: bucket,
            Key: key,
            UploadId: uploadId,
            PartNumber: partNumber,
            ContentLength: part.length,
          }),
          { method: 'PUT', body: part },
          { signHeaders: ['content-length'], etag: true },
        );
        uploaded.push({ partNumber, etag: res.headers.get('etag') });
      }
      const xml = uploaded
        .map(
          ({ partNumber, etag }) =>
            `<Part><PartNumber>${partNumber}</PartNumber><ETag>${etag.replace(/"/g, '&quot;')}</ETag></Part>`,
        )
        .join('');
      const { text } = await browserRequest(
        'complete (POST ?uploadId)',
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
        }),
        {
          method: 'POST',
          body: `<CompleteMultipartUpload>${xml}</CompleteMultipartUpload>`,
        },
      );
      created.add(key);
      const mib = parts.reduce((sum, part) => sum + part.length, 0) / 2 ** 20;
      return {
        detail: `${mib.toFixed(2)} MiB, ETag ${(/<ETag>([^<]+)/.exec(text)?.[1] ?? '?').replaceAll('&quot;', '"')}`,
      };
    } catch (error) {
      await abortMultipart(key, uploadId).catch(() => {});
      throw error;
    }
  },
);

await check('multipart abort from the browser (DELETE ?uploadId)', async () => {
  const key = `${prefix}/aborted.bin`;
  await abortMultipart(key, await createMultipart(key));
});

await check(`public router blocks writes to ${lockedBucket}`, async () => {
  const url = await sign(
    new PutObjectCommand({
      Bucket: lockedBucket,
      Key: `${prefix}/should-not-exist`,
    }),
  );
  const res = await fetch(url, { method: 'PUT', body: 'x' });
  const text = await res.text();
  if (isTraefik404(res, text)) return { detail: '404 from Traefik' };
  if (res.ok) {
    throw new Error(
      `the write went through: the router allows it and the key can write to ${lockedBucket}. Delete ${lockedBucket}/${prefix}/should-not-exist`,
    );
  }
  throw new Error(
    `Traefik passed it to Garage, which answered ${describe(res, text)}`,
  );
});

await check(`public router blocks preflights to ${lockedBucket}`, async () => {
  const res = await fetch(
    `${endpoint}/${lockedBucket}/${prefix}/preflight.bin`,
    {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT' },
    },
  );
  const text = await res.text();
  if (isTraefik404(res, text)) return { detail: '404 from Traefik' };
  throw new Error(
    `Traefik passed it to Garage, which answered ${describe(res, text)}`,
  );
});

if (flags.slow) {
  await check(
    `slow PUT over ${slowSeconds}s (Traefik's default read timeout is 60s)`,
    async () => {
      const rate = 16 * 1024; // bytes per second
      const size = rate * slowSeconds;
      const key = `${prefix}/slow.bin`;
      const url = new URL(
        await sign(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            ContentLength: size,
          }),
          ['content-length'],
          slowSeconds + 300,
        ),
      );
      const started = Date.now();
      const elapsed = () => Math.round((Date.now() - started) / 1000);
      const { status, body } = await new Promise((resolve, reject) => {
        const transport = url.protocol === 'https:' ? https : http;
        const req = transport.request(
          url,
          {
            method: 'PUT',
            headers: { 'Content-Length': size, Origin: origin },
          },
          (res) => {
            // Traefik can answer before the body is done; stop sending if it does.
            clearInterval(timer);
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => (text += chunk));
            res.on('end', () =>
              resolve({ status: res.statusCode, body: text }),
            );
          },
        );
        let sent = 0;
        const timer = setInterval(() => {
          const chunk = randomBytes(Math.min(rate, size - sent));
          req.write(chunk);
          sent += chunk.length;
          process.stdout.write(
            `\r  ${Math.floor((sent / size) * 100)}% (${elapsed()}s)`,
          );
          if (sent >= size) {
            clearInterval(timer);
            process.stdout.write('\n');
            req.end();
          }
        }, 1000);
        req.on('error', (error) => {
          clearInterval(timer);
          process.stdout.write('\n');
          reject(
            new Error(
              `connection failed after ${elapsed()}s: ${error.message}`,
            ),
          );
        });
      });
      if (status < 200 || status >= 300) {
        throw new Error(`${describe({ status }, body)} after ${elapsed()}s`);
      }
      created.add(key);
      return { detail: `${(size / 2 ** 20).toFixed(2)} MiB in ${elapsed()}s` };
    },
  );
}

await check('cleanup deletes (DELETE through the public router)', async () => {
  for (const key of created) {
    await send(
      `delete ${key}`,
      new DeleteObjectCommand({ Bucket: bucket, Key: key }),
    );
  }
  return { detail: `${created.size} objects` };
});

if (flags.browser) {
  const key = `${prefix}/browser.bin`;
  const url = await sign(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: 'application/octet-stream',
    }),
    ['content-type'],
    900,
  );
  console.log(`
Paste this into the devtools console on ${origins.join(' or ')} within 15 minutes.
It should print "200" and an ETag. An ETag of null means ETag isn't exposed; a TypeError is CORS (or the page's CSP).
It leaves ${bucket}/${key} behind for the lifecycle rule to expire.

await fetch(${JSON.stringify(url)}, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob(['hello from the browser']) }).then((r) => console.log(r.status, r.headers.get('etag')));
`);
}

// MARK: summary

const count = (status) => results.filter((result) => result === status).length;
console.log(
  `\n${count('pass')} passed, ${count('warn')} warnings, ${count('fail')} failed${count('skip') ? `, ${count('skip')} skipped` : ''}`,
);
process.exit(count('fail') > 0 ? 1 : 0);
