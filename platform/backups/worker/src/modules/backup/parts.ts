// No imports, so the spec can run this file on Node's type stripping.

/** S3's limits on a multipart upload. */
export const MAX_PARTS = 10_000;
export const MIN_PART_BYTES = 5 * 1024 * 1024;

/**
 * The part size for an object of `sizeBytes`: `preferred`, unless the object wouldn't fit in
 * S3's 10,000 parts at that size, then the smallest size (in whole MiB) where it does.
 */
export function partSizeFor(sizeBytes: number, preferred: number): number {
  const mib = 1024 * 1024;
  const needed = Math.ceil(Math.ceil(sizeBytes / MAX_PARTS) / mib) * mib;
  return Math.max(preferred, needed, MIN_PART_BYTES);
}

/**
 * Cuts a byte stream into parts of exactly `partSize` bytes (the last one shorter), in order. An
 * empty stream is one empty part, so every object has at least one.
 */
export async function* readParts(
  stream: AsyncIterable<Uint8Array>,
  partSize: number,
): AsyncGenerator<Buffer> {
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let yielded = false;
  for await (const chunk of stream) {
    let rest = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    while (rest.length > 0) {
      const take = Math.min(partSize - pendingBytes, rest.length);
      pending.push(rest.subarray(0, take));
      pendingBytes += take;
      rest = rest.subarray(take);
      if (pendingBytes === partSize) {
        yield Buffer.concat(pending, pendingBytes);
        yielded = true;
        pending = [];
        pendingBytes = 0;
      }
    }
  }
  if (pendingBytes > 0 || !yielded) {
    yield Buffer.concat(pending, pendingBytes);
  }
}

/**
 * Reads up to `count` items ahead, for a caller that has to know what's coming, and gives every
 * item back through `all`: the ones in `ahead`, then the rest.
 *
 * `all` takes items out of `ahead` as it yields them, so nothing here keeps one in memory after
 * it's been used. Don't keep a reference to one either.
 */
export async function readAhead<T>(
  items: AsyncGenerator<T>,
  count: number,
): Promise<{ ahead: T[]; all: AsyncGenerator<T> }> {
  const ahead: T[] = [];
  while (ahead.length < count) {
    const next = await items.next();
    if (next.done) break;
    ahead.push(next.value);
  }
  async function* all(): AsyncGenerator<T> {
    while (ahead.length > 0) yield* ahead.splice(0, 1);
    yield* items;
  }
  return { ahead, all: all() };
}

/**
 * Runs `task` on each item as it comes, at most `concurrency` at once, and only pulls the next
 * item when there's room (so a stream source is read no faster than tasks finish). Stops pulling
 * at the first failure (a task's or the items'), waits for the tasks already running, then throws
 * it, so nothing is still running once this returns.
 *
 * Returns the results in the items' order.
 */
export async function mapConcurrent<T, R>(
  items: AsyncIterable<T>,
  concurrency: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const running = new Set<Promise<void>>();
  let failed = false;
  let failure: unknown;
  const fail = (error: unknown) => {
    if (failed) return;
    failed = true;
    failure = error;
  };
  let index = 0;
  try {
    for await (const item of items) {
      // A task may have failed while the next item was being read.
      if (failed) break;
      const i = index++;
      const run: Promise<void> = task(item, i)
        .then((result) => {
          results[i] = result;
        })
        .catch(fail)
        .finally(() => running.delete(run));
      running.add(run);
      if (running.size >= concurrency) await Promise.race(running);
      if (failed) break;
    }
  } catch (error) {
    // The items themselves failed (e.g. the stream broke): still wait for what's running.
    fail(error);
  }
  await Promise.all(running);
  if (failed) throw failure;
  return results;
}
