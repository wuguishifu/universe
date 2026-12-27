import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Session, SignedOutError } from './session';

const HOUR_MS = 60 * 60 * 1000;

function jwt(id: string, lastsMs: number): string {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({})}.${part({ id, exp: (Date.now() + lastsMs) / 1000 })}.sig`;
}

describe('Session', () => {
  let dir = '';
  let url = '';
  let calls: string[] = [];
  /** What Convex's `auth:signIn` answers each call with. */
  let answers: (string | null)[] = [];
  let onCall: (() => void) | undefined;
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      calls.push(body);
      onCall?.();
      const token = answers.shift();
      const value = {
        tokens: token ? { token, refreshToken: `r${calls.length}` } : null,
      };
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: 'success', value, logLines: [] }));
    });
  });
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'uploader-session-'));
    calls = [];
    onCall = undefined;
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the session in a file only its owner can read', async () => {
    const file = path.join(dir, 'session.json');
    const token = jwt('a', HOUR_MS);
    answers = [token];
    await new Session(file, url).signIn('alice@example.com', 'secret');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(await new Session(file, url).token(), token);
    assert.equal(calls.length, 1);
  });

  it('signs in again after the session is over, and leaves nothing behind', async () => {
    const session = new Session(path.join(dir, 'session.json'), url);
    const token = jwt('b', HOUR_MS);
    answers = [jwt('a', 60_000), null, token];
    await session.signIn('alice@example.com', 'secret');
    await assert.rejects(session.token(), SignedOutError);
    await session.signIn('alice@example.com', 'secret');
    assert.equal(await session.token(), token);
    session.signOut();
    assert.deepEqual(readdirSync(dir), []);
  });

  it('refreshes once for everyone who asks, with the latest refresh token', async () => {
    const session = new Session(path.join(dir, 'session.json'), url);
    const fresh = jwt('b', HOUR_MS);
    answers = [jwt('a', 60_000), fresh];
    await session.signIn('alice@example.com', 'secret');
    const tokens = await Promise.all([session.token(), session.token()]);
    assert.deepEqual(tokens, [fresh, fresh]);
    assert.equal(calls.length, 2);
    assert.match(calls[1] ?? '', /"refreshToken":"r1"/);
  });

  it('uses what another command saved, if that used the refresh token first', async () => {
    const file = path.join(dir, 'session.json');
    const session = new Session(file, url);
    answers = [jwt('a', 60_000)];
    await session.signIn('alice@example.com', 'secret');
    const theirs = jwt('b', HOUR_MS);
    const saved = JSON.stringify({
      token: theirs,
      refreshToken: 'theirs',
      convexUrl: url,
    });
    // Saved while this one's refresh is on its way, to be refused.
    onCall = () => writeFileSync(file, saved);
    answers = [null];
    assert.equal(await session.token(), theirs);
    assert.equal(session.signedOut, false);
    assert.equal(session.exists, true);
  });

  it('says so when the session is over', async () => {
    const session = new Session(path.join(dir, 'session.json'), url);
    answers = [jwt('a', 60_000), null];
    await session.signIn('alice@example.com', 'secret');
    await assert.rejects(session.token(), SignedOutError);
    assert.equal(session.signedOut, true);
    assert.equal(session.exists, false);
    assert.equal(
      new Session(path.join(dir, 'session.json'), url).exists,
      false,
    );

    // Never deleted, since another command may have just saved the next one there.
    assert.ok(existsSync(path.join(dir, 'session.json')));
    const theirs = jwt('b', HOUR_MS);
    writeFileSync(
      path.join(dir, 'session.json'),
      JSON.stringify({ token: theirs, refreshToken: 'next', convexUrl: url }),
    );
    assert.equal(await session.token(), theirs);
  });
});
