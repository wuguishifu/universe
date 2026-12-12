#!/usr/bin/env node
// Takes a new snapshot of Discord's list of detectable games: uploads it, the trimmed list made
// from it and the games' icons, to the build-assets bucket, then points source.json at the trimmed
// list and icons.source.json at the icons. Commit both to ship them. Run with
// `nx refresh clipper-games`.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildAssets, putObject } from '../../../tools/build-assets/s3.mjs';

import { trim, trimIcons } from './trim.mjs';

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
const list = trim(applications, version);
const trimmed = Buffer.from(JSON.stringify(list));
const icons = Buffer.from(JSON.stringify(trimIcons(applications, list)));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const prefix = `clipper/games/${version}`;
const pointer = { key: `${prefix}/games.json`, sha256: sha256(trimmed) };
const iconsPointer = { key: `${prefix}/icons.json`, sha256: sha256(icons) };

const bucket = buildAssets();
await putObject(
  bucket,
  `${prefix}/discord-detectable.json`,
  raw,
  'application/json',
);
await putObject(bucket, pointer.key, trimmed, 'application/json');
await putObject(bucket, iconsPointer.key, icons, 'application/json');

writeFileSync(
  join(here, 'source.json'),
  `${JSON.stringify(pointer, null, 2)}\n`,
);
writeFileSync(
  join(here, 'icons.source.json'),
  `${JSON.stringify(iconsPointer, null, 2)}\n`,
);
writeFileSync(join(here, 'games.json'), trimmed);
writeFileSync(join(here, 'icons.json'), icons);

console.log(
  `${applications.length} applications → ${list.games.length} games (${raw.length} → ${trimmed.length} bytes)`,
);
console.log(
  `${Object.keys(JSON.parse(icons.toString('utf8')).icons).length} of them have icons (${icons.length} bytes)`,
);
console.log(
  `uploaded ${prefix}/ and updated source.json and icons.source.json: commit them to ship this list`,
);
