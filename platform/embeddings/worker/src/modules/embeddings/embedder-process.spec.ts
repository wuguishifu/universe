// Run with `nx test embeddings-worker` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import {
  EmbedderProcess,
  EmbedderRequestError,
  EmbedderUnavailableError,
  type EmbedderProcessOptions,
} from './embedder-process.ts';

const FAKE_EMBEDDER = path.join(import.meta.dirname, 'fake-embedder.mjs');

const logs: string[] = [];
const logger = {
  log: (message: string) => logs.push(`log: ${message}`),
  warn: (message: string) => logs.push(`warn: ${message}`),
  error: (message: string) => logs.push(`error: ${message}`),
};

let running: EmbedderProcess | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  logs.length = 0;
});

function embedder(
  options: Partial<EmbedderProcessOptions> & { fakeArgs?: string[] } = {},
) {
  const { fakeArgs = [], ...rest } = options;
  running = new EmbedderProcess({
    command: process.execPath,
    args: [FAKE_EMBEDDER, ...fakeArgs],
    logger,
    restartDelayMs: () => 10,
    ...rest,
  });
  return running;
}

/** The fake's vectors are [input length], as one base64 float32. */
const lengthOf = (vector: string) =>
  Buffer.from(vector, 'base64').readFloatLE(0);

describe('EmbedderProcess', () => {
  it('starts, then embeds inputs in order', async () => {
    const child = embedder();
    assert.deepEqual(await child.start(), { dimensions: 1 });

    const embeddings = await child.embed({ inputs: ['a', 'abc', 'ab'] });
    assert.deepEqual(
      embeddings.map((e) => lengthOf(e.vector)),
      [1, 3, 2],
    );
    assert.deepEqual(
      embeddings.map((e) => e.tokens),
      [2, 4, 3],
    );
  });

  it('logs what the embedder prints instead of reading it as a response', async () => {
    const child = embedder();
    await child.start();
    await child.embed({ inputs: ['a'] });
    assert.ok(logs.includes('log: a library printing to stdout'));
  });

  it('answers concurrent requests by ID', async () => {
    const child = embedder();
    await child.start();
    const [a, b] = await Promise.all([
      child.embed({ inputs: ['aaaa'] }),
      child.embed({ inputs: ['bb'] }),
    ]);
    assert.equal(lengthOf(a[0]?.vector ?? ''), 4);
    assert.equal(lengthOf(b[0]?.vector ?? ''), 2);
  });

  it('rejects a request the embedder fails, and keeps going', async () => {
    const child = embedder();
    await child.start();
    await assert.rejects(
      child.embed({ inputs: ['error'] }),
      (error) =>
        error instanceof EmbedderRequestError &&
        error.message === 'ValueError: bad input',
    );
    assert.equal((await child.embed({ inputs: ['ok'] })).length, 1);
  });

  it('fails the request in flight when the embedder crashes, then restarts it', async () => {
    const child = embedder();
    await child.start();
    await assert.rejects(
      child.embed({ inputs: ['crash'] }),
      (error) =>
        error instanceof EmbedderUnavailableError &&
        /exited with code 3/.test(error.message),
    );
    // Waits for the restart rather than failing.
    assert.equal((await child.embed({ inputs: ['ok'] })).length, 1);
    assert.ok(logs.includes('log: The embedder restarted'));
  });

  it('restarts an embedder that stops answering', async () => {
    const child = embedder({ requestTimeoutMs: 200 });
    await child.start();
    await assert.rejects(
      child.embed({ inputs: ['hang'] }),
      (error) =>
        error instanceof EmbedderUnavailableError &&
        /didn't answer/.test(error.message),
    );
    assert.equal((await child.embed({ inputs: ['ok'] })).length, 1);
  });

  it('rejects start when the embedder exits before it is ready', async () => {
    const child = embedder({ fakeArgs: ['--fail-start'] });
    await assert.rejects(child.start(), /exited with code 1/);
    assert.ok(logs.includes('warn: could not load the model'));
  });

  it("rejects start when the command doesn't exist", async () => {
    running = new EmbedderProcess({
      command: path.join(import.meta.dirname, 'no-such-embedder'),
      args: [],
      logger,
    });
    await assert.rejects(running.start(), /couldn't be started/);
  });

  it('stops the embedder, after which requests fail', async () => {
    const child = embedder();
    await child.start();
    await child.stop();
    await assert.rejects(
      child.embed({ inputs: ['a'] }),
      EmbedderUnavailableError,
    );
  });

  it('lets a request in flight finish when stopping', async () => {
    const child = embedder();
    await child.start();
    const answer = child.embed({ inputs: ['slow'] });
    // Give the request time to reach the embedder before stopping.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await child.stop();
    assert.equal(lengthOf((await answer)[0]?.vector ?? ''), 4);
  });

  it('fails a request waiting for a restart when stopping, so shutdown never hangs', async () => {
    const child = embedder({ restartDelayMs: () => 60_000 });
    await child.start();
    await assert.rejects(
      child.embed({ inputs: ['crash'] }),
      EmbedderUnavailableError,
    );
    const waiting = child.embed({ inputs: ['a'] });
    const startTime = Date.now();
    await child.stop();
    await assert.rejects(
      waiting,
      (error) =>
        error instanceof EmbedderUnavailableError &&
        /stopped/.test(error.message),
    );
    assert.ok(Date.now() - startTime < 1000);
  });
});
