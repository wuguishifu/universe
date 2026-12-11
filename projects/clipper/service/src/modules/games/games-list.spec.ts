// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { loadGamesList, respond } from './games-list.ts';

const dir = mkdtempSync(join(tmpdir(), 'games-list-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const file = join(dir, 'games.json');
const content = JSON.stringify({
  version: '2026-12-11',
  games: [['VALORANT', ['win64/valorant-win64-shipping.exe']]],
});
writeFileSync(file, content);
const loaded = loadGamesList(file);
assert.ok(loaded);
const list = loaded;

describe('loadGamesList', () => {
  it('reads the version and gzips the file', () => {
    assert.equal(list.version, '2026-12-11');
    assert.equal(gunzipSync(list.gzipped).toString('utf8'), content);
    assert.match(list.etag, /^"[0-9a-f]{32}"$/);
  });

  it('has nothing to serve without the file', () => {
    assert.equal(loadGamesList(join(dir, 'missing.json')), undefined);
  });
});

describe('respond', () => {
  it('answers 503 without a list', () => {
    assert.equal(respond(undefined, {}).status, 503);
  });

  it('sends gzip to clients that take it', () => {
    const response = respond(list, { acceptEncoding: 'br, gzip;q=0.8' });
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-encoding'], 'gzip');
    assert.equal(response.body, list.gzipped);
    assert.equal(response.headers.etag, list.etag);
  });

  it('sends plain JSON otherwise', () => {
    for (const acceptEncoding of [undefined, 'br', 'gzip;q=0']) {
      const response = respond(list, { acceptEncoding });
      assert.equal(response.headers['content-encoding'], undefined);
      assert.equal(response.body, list.json);
    }
  });

  it('answers 304 when the client has this list', () => {
    for (const ifNoneMatch of [
      list.etag,
      `W/${list.etag}`,
      `"other", ${list.etag}`,
      '*',
    ]) {
      const response = respond(list, { ifNoneMatch, acceptEncoding: 'gzip' });
      assert.equal(response.status, 304, ifNoneMatch);
      assert.equal(response.body, undefined);
    }
    assert.equal(respond(list, { ifNoneMatch: '"other"' }).status, 200);
  });
});
