#!/usr/bin/env node
// Downloads the build asset a committed pointer names, unless the file is already there.
//
// Usage: node tools/build-assets/fetch.mjs <pointer.json> <out file>
//
// The pointer is `{ "key": "<object key>", "sha256": "<hex>" }`. The file is written only once its
// SHA-256 matches. In CI (CI=true) a failure fails the build; elsewhere it's a warning, so a build
// without access to the bucket still runs, without the asset.

import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';

import { buildAssets, getObject } from './s3.mjs';

const [pointerPath, outPath] = process.argv.slice(2);
if (!pointerPath || !outPath) {
  console.error(
    'usage: node tools/build-assets/fetch.mjs <pointer.json> <out file>',
  );
  process.exit(2);
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const required = process.env.CI === 'true' || process.env.CI === '1';

const { key, sha256: expected } = JSON.parse(readFileSync(pointerPath, 'utf8'));

if (existsSync(outPath) && sha256(readFileSync(outPath)) === expected) {
  console.log(`${outPath} is up to date (${key})`);
  process.exit(0);
}

try {
  const bytes = await getObject(buildAssets(), key);
  const actual = sha256(bytes);
  if (actual !== expected) {
    throw new Error(
      `${key} has SHA-256 ${actual}, but the pointer says ${expected}`,
    );
  }
  // Written beside the file and moved over it, so a failed write never leaves half a file.
  writeFileSync(`${outPath}.tmp`, bytes);
  renameSync(`${outPath}.tmp`, outPath);
  console.log(`fetched ${key} to ${outPath} (${bytes.length} bytes)`);
} catch (error) {
  const message = `couldn't fetch ${key}: ${error.message ?? error}`;
  if (required) {
    console.error(`ERROR: ${message}`);
    process.exit(1);
  }
  // An older file left from before the pointer moved isn't what the pointer names: drop it, so the
  // build goes without rather than shipping the old asset.
  rmSync(outPath, { force: true });
  console.warn(`WARNING: ${message}\nWARNING: building without ${outPath}`);
}
