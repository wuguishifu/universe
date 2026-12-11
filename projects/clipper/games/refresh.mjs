#!/usr/bin/env node
// Takes a new snapshot of Discord's list of detectable games: uploads it, and the trimmed list made
// from it, to the build-assets bucket, then points source.json at the trimmed list. Commit
// source.json to ship it. Run with `nx refresh clipper-games`.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildAssets, putObject } from '../../../tools/build-assets/s3.mjs';

import { trim } from './trim.mjs';

const DISCORD_DETECTABLE = 'https://discord.com/api/applications/detectable';
// Discord's list has tens of thousands of apps: much fewer means something went wrong.
const MIN_APPLICATIONS = 1000;

const here = dirname(fileURLToPath(import.meta.url));

const response = await fetch(DISCORD_DETECTABLE, {
  headers: { 'User-Agent': 'clipper-games-refresh' },
});
if (!response.ok) {
  throw new Error(`${DISCORD_DETECTABLE} answered ${response.status}`);
}
const raw = Buffer.from(await response.arrayBuffer());
const applications = JSON.parse(raw.toString('utf8'));
if (!Array.isArray(applications) || applications.length < MIN_APPLICATIONS) {
  throw new Error(
    `expected a list of at least ${MIN_APPLICATIONS} applications, got ${applications?.length}`,
  );
}

const version = new Date().toISOString().slice(0, 10);
const trimmed = Buffer.from(JSON.stringify(trim(applications, version)));
const sha256 = createHash('sha256').update(trimmed).digest('hex');
const prefix = `clipper/games/${version}`;
const pointer = { key: `${prefix}/games.json`, sha256 };

const bucket = buildAssets();
await putObject(
  bucket,
  `${prefix}/discord-detectable.json`,
  raw,
  'application/json',
);
await putObject(bucket, pointer.key, trimmed, 'application/json');

writeFileSync(
  join(here, 'source.json'),
  `${JSON.stringify(pointer, null, 2)}\n`,
);
writeFileSync(join(here, 'games.json'), trimmed);

const { games } = JSON.parse(trimmed.toString('utf8'));
console.log(
  `${applications.length} applications → ${games.length} games (${raw.length} → ${trimmed.length} bytes)`,
);
console.log(
  `uploaded ${prefix}/ and updated source.json: commit it to ship this list`,
);
