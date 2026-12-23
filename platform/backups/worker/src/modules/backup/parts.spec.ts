// Run with `nx test backups-worker` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { mapConcurrent, partSizeFor, readAhead, readParts } from './parts.ts';

const MIB = 1024 * 1024;

async function* chunks(...sizes: number[]): AsyncGenerator<Uint8Array> {
  let byte = 0;
  for (const size of sizes) {
    const chunk = new Uint8Array(size);
    for (let i = 0; i < size; i++) chunk[i] = byte++ % 251;
    yield chunk;
  }
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

describe('readParts', () => {
  it('cuts across chunk boundaries into exact parts, in order', async () => {
    const parts = await collect(readParts(chunks(3, 7, 1, 9), 4));
    assert.deepEqual(
      parts.map((part) => part.length),
      [4, 4, 4, 4, 4],
    );
    const joined = Buffer.concat(parts);
    assert.deepEqual(
      [...joined],
      Array.from({ length: 20 }, (_, i) => i % 251),
    );
  });

  it('leaves the last part short', async () => {
    const parts = await collect(readParts(chunks(10), 4));
    assert.deepEqual(
      parts.map((part) => part.length),
      [4, 4, 2],
    );
  });

  it('makes an empty object one empty part', async () => {
    const parts = await collect(readParts(chunks(), 4));
    assert.deepEqual(
      parts.map((part) => part.length),
      [0],
    );
  });
});

describe('partSizeFor', () => {
  it('keeps the preferred size while 10,000 parts are enough', () => {
    assert.equal(partSizeFor(16 * 1024 * MIB, 16 * MIB), 16 * MIB);
  });

  it('grows to whole MiB when they would not be', () => {
    // 200 GiB / 10,000 = 20.48 MiB, so 21 MiB.
    assert.equal(partSizeFor(200 * 1024 * MIB, 16 * MIB), 21 * MIB);
  });
});

describe('readAhead', () => {
  async function* numbers(count: number): AsyncGenerator<number> {
    for (let i = 0; i < count; i++) yield i;
  }

  it('gives back what it read ahead, then the rest, in order', async () => {
    const { ahead, all } = await readAhead(numbers(5), 2);
    assert.deepEqual(ahead, [0, 1]);
    assert.deepEqual(await collect(all), [0, 1, 2, 3, 4]);
  });

  it('reads fewer if there are fewer', async () => {
    const { ahead, all } = await readAhead(numbers(1), 2);
    assert.deepEqual(ahead, [0]);
    assert.deepEqual(await collect(all), [0]);
  });

  it('lets go of each item once it has been used', async () => {
    setFlagsFromString('--expose-gc');
    const gc: () => void = runInNewContext('gc');
    const refs: WeakRef<object>[] = [];
    async function* objects(): AsyncGenerator<object> {
      for (let i = 0; i < 5; i++) {
        const item = { i };
        refs.push(new WeakRef(item));
        yield item;
      }
    }

    const { all } = await readAhead(objects(), 2);
    for (let i = 0; i < 4; i++) await all.next();
    // A WeakRef keeps its target until the current job ends.
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    assert.deepEqual(
      refs.slice(0, 2).map((ref) => ref.deref()),
      [undefined, undefined],
    );
  });
});

describe('mapConcurrent', () => {
  it('never runs more than the limit, and keeps the order', async () => {
    let running = 0;
    let most = 0;
    const results = await mapConcurrent(
      collectable([1, 2, 3, 4, 5, 6]),
      2,
      async (n) => {
        running++;
        most = Math.max(most, running);
        await sleep(n % 2 ? 5 : 1);
        running--;
        return n * 10;
      },
    );
    assert.deepEqual(results, [10, 20, 30, 40, 50, 60]);
    assert.equal(most, 2);
  });

  it('stops pulling after a failure and waits for what was running', async () => {
    const started: number[] = [];
    let finished = 0;
    await assert.rejects(
      mapConcurrent(collectable([1, 2, 3, 4, 5, 6]), 2, async (n) => {
        started.push(n);
        await sleep(n === 1 ? 1 : 10);
        if (n === 1) throw new Error('part 1');
        finished++;
        return n;
      }),
      /part 1/,
    );
    assert.deepEqual(started, [1, 2]);
    assert.equal(finished, 1);
  });

  it('waits for what was running when the items fail', async () => {
    let finished = 0;
    async function* broken() {
      yield 1;
      throw new Error('stream broke');
    }
    await assert.rejects(
      mapConcurrent(broken(), 4, async () => {
        await sleep(5);
        finished++;
      }),
      /stream broke/,
    );
    assert.equal(finished, 1);
  });
});

async function* collectable<T>(items: T[]): AsyncGenerator<T> {
  yield* items;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
