// Run with `nx test clipper-ui` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  clampVolume,
  createVolumeStore,
  DEFAULT_VOLUME,
  parseVolume,
  VOLUME_STORAGE_KEY,
} from './volume.ts';

function memoryStorage(initial?: string) {
  const items = new Map<string, string>();
  if (initial !== undefined) items.set(VOLUME_STORAGE_KEY, initial);
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe('parseVolume', () => {
  it('reads a stored volume', () => {
    assert.deepEqual(parseVolume('{"volume":0.4,"muted":true}'), {
      volume: 0.4,
      muted: true,
    });
  });

  it('falls back to the default for nothing or junk', () => {
    for (const raw of [null, '', 'nope', '42', 'null', '[]']) {
      assert.deepEqual(parseVolume(raw), DEFAULT_VOLUME, String(raw));
    }
  });

  it('clamps the volume and fills in what is missing or wrong', () => {
    assert.deepEqual(parseVolume('{"volume":3}'), { volume: 1, muted: false });
    assert.deepEqual(parseVolume('{"volume":-1,"muted":"yes"}'), {
      volume: 0,
      muted: false,
    });
    assert.deepEqual(parseVolume('{"volume":"loud","muted":true}'), {
      volume: 1,
      muted: true,
    });
  });
});

describe('clampVolume', () => {
  it('keeps the volume within 0 to 1', () => {
    assert.equal(clampVolume(0.5), 0.5);
    assert.equal(clampVolume(-0.2), 0);
    assert.equal(clampVolume(1.5), 1);
    assert.equal(clampVolume(Number.NaN), 1);
  });
});

describe('createVolumeStore', () => {
  it('starts at what is stored', () => {
    const store = createVolumeStore(
      memoryStorage('{"volume":0.25,"muted":false}'),
    );
    assert.deepEqual(store.get(), { volume: 0.25, muted: false });
    assert.equal(store.get(), store.get());
  });

  it('stores what is set and tells subscribers', () => {
    const storage = memoryStorage();
    const store = createVolumeStore(storage);
    let calls = 0;
    store.subscribe(() => calls++);
    store.set({ volume: 0.6, muted: true });
    assert.deepEqual(store.get(), { volume: 0.6, muted: true });
    assert.deepEqual(parseVolume(storage.getItem(VOLUME_STORAGE_KEY)), {
      volume: 0.6,
      muted: true,
    });
    assert.equal(calls, 1);
    // A store opened later, as after a reload, starts there.
    assert.deepEqual(createVolumeStore(storage).get(), {
      volume: 0.6,
      muted: true,
    });
  });

  it('ignores a set that changes nothing, and clamps', () => {
    const store = createVolumeStore(memoryStorage());
    let calls = 0;
    store.subscribe(() => calls++);
    store.set(DEFAULT_VOLUME);
    assert.equal(calls, 0);
    store.set({ volume: 2, muted: false });
    assert.equal(calls, 0);
    store.set({ volume: -1, muted: false });
    assert.deepEqual(store.get(), { volume: 0, muted: false });
    assert.equal(calls, 1);
  });

  it('picks up a change another tab stored', () => {
    const storage = memoryStorage();
    const store = createVolumeStore(storage);
    store.get();
    let calls = 0;
    store.subscribe(() => calls++);
    storage.setItem(VOLUME_STORAGE_KEY, '{"volume":0.1,"muted":false}');
    store.refresh();
    assert.deepEqual(store.get(), { volume: 0.1, muted: false });
    assert.equal(calls, 1);
  });

  it('works without storage, or when it throws', () => {
    const none = createVolumeStore(null);
    none.set({ volume: 0.3, muted: false });
    assert.deepEqual(none.get(), { volume: 0.3, muted: false });

    const broken = createVolumeStore({
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    });
    assert.deepEqual(broken.get(), DEFAULT_VOLUME);
    broken.set({ volume: 0.7, muted: false });
    assert.deepEqual(broken.get(), { volume: 0.7, muted: false });
  });
});
