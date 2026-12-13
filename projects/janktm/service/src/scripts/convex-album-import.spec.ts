// Run with `nx test janktm-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  type ConvexAlbum,
  type ConvexAlbumExport,
  type ConvexItem,
  idsFor,
  ImportBlockedError,
  planImport,
} from './convex-album-import.ts';

const T0 = Date.UTC(2026, 0, 1);

const album = (overrides: Partial<ConvexAlbum> = {}): ConvexAlbum => ({
  _id: 'album1',
  _creationTime: T0,
  slug: 'grad',
  title: '2022-06-12 Graduation',
  ...overrides,
});

const item = (overrides: Partial<ConvexItem> = {}): ConvexItem => ({
  _id: 'item1',
  _creationTime: T0 + 1000.25,
  albumId: 'album1',
  fileName: 'IMG_1.HEIC',
  kind: 'photo',
  original: { bucket: 'orig', key: 'k/IMG_1.HEIC', etag: 'e', sizeBytes: 100 },
  checksumCrc64nvme: 'AAAAAAAAAAA=',
  media: { width: 4032.0, height: 3024.0, orientation: 6.0 },
  takenAt: T0 - 5000,
  takenAtSource: 'metadata',
  width: 1536.0,
  height: 2048.0,
  status: 'ready',
  derivatives: {
    thumb: {
      bucket: 'derived',
      key: 'item1/thumb.webp',
      contentType: 'image/webp',
      sizeBytes: 10.0,
      width: 384.0,
      height: 512.0,
    },
  },
  ...overrides,
});

const data = (
  overrides: Partial<ConvexAlbumExport> = {},
): ConvexAlbumExport => ({
  albums: [album()],
  items: [item()],
  uploads: [],
  tasks: [],
  ...overrides,
});

describe('planImport', () => {
  it('maps albums and items to rows, keeping their Convex IDs', () => {
    const plan = planImport(
      data({
        albums: [album({ createdAt: T0 - 86_400_000, coverItemId: 'item1' })],
        items: [
          item({
            motion: {
              bucket: 'orig',
              key: 'k/IMG_1.MOV',
              etag: 'm',
              sizeBytes: 50,
            },
            job: {
              token: '0b6f5b0e-2c55-4c43-8d6e-5b8ef0b5f0a1',
              state: 'queued',
              derivatives: ['display'],
              queuedAt: T0 + 2000,
            },
            backup: { status: 'queued', queuedAt: T0 + 1500 },
            garbage: [{ bucket: 'derived', key: 'item1/old.webp' }],
          }),
        ],
        uploads: [
          {
            _id: 'up1',
            _creationTime: T0,
            albumId: 'album1',
            uploaderId: 'user1',
            fileName: 'IMG_1.HEIC',
            status: 'done',
            itemId: 'item1',
          },
        ],
      }),
    );
    const [albumRow] = plan.albums;
    const [itemRow] = plan.items;
    assert.equal(albumRow?.legacyId, 'album1');
    assert.deepEqual(albumRow?.happenedAt, new Date(T0 - 86_400_000));
    assert.equal(albumRow?.coverItemId, itemRow?.id);
    assert.equal(itemRow?.legacyId, 'item1');
    assert.equal(itemRow?.albumId, albumRow?.id);
    assert.equal(itemRow?.uploadedBy, 'user1');
    assert.equal(itemRow?.motionKey, 'k/IMG_1.MOV');
    assert.equal(itemRow?.orientation, 6);
    assert.deepEqual(itemRow?.takenAt, new Date(T0 - 5000));
    assert.deepEqual(
      plan.derivatives.map((row) => [row.kind, row.key, row.itemId]),
      [['thumb', 'item1/thumb.webp', itemRow?.id]],
    );
    assert.equal(
      plan.itemJobs[0]?.token,
      '0b6f5b0e-2c55-4c43-8d6e-5b8ef0b5f0a1',
    );
    assert.equal(plan.itemBackups[0]?.status, 'queued');
    assert.deepEqual(plan.pendingDeletes, [
      { bucket: 'derived', key: 'item1/old.webp' },
    ]);
    assert.deepEqual(
      plan.report.unprocessed.map((row) => row.why),
      ['listed, but its reprocess never finished'],
    );
  });

  it("leaves out Convex's duplicates, listing their objects", () => {
    const plan = planImport(
      data({
        items: [
          item(),
          item({
            _id: 'dup',
            status: 'duplicate',
            duplicateOf: 'item1',
            derivatives: {},
            original: {
              bucket: 'orig',
              key: '.uploads/dup',
              etag: 'e',
              sizeBytes: 100,
            },
          }),
        ],
      }),
    );
    assert.equal(plan.items.length, 1);
    assert.deepEqual(plan.report.duplicates, [
      {
        convexId: 'dup',
        album: 'grad',
        fileName: 'IMG_1.HEIC',
        objects: ['orig/.uploads/dup'],
      },
    ]);
  });

  it('keeps one item of a file an album has twice: the first ready one', () => {
    const plan = planImport(
      data({
        items: [
          item({
            _id: 'older-pending',
            _creationTime: T0,
            status: 'pending',
            derivatives: {},
          }),
          item({ _id: 'ready', _creationTime: T0 + 10 }),
          item({ _id: 'newer-ready', _creationTime: T0 + 20 }),
          // Another album may have the same file.
          item({ _id: 'other-album', albumId: 'album2' }),
        ],
        albums: [
          album({ coverItemId: 'older-pending' }),
          album({ _id: 'album2', slug: 'other' }),
        ],
      }),
    );
    assert.deepEqual(plan.items.map((row) => row.legacyId).sort(), [
      'other-album',
      'ready',
    ]);
    assert.deepEqual(
      plan.report.collisions.map((row) => [row.convexId, row.keptInstead]),
      [
        ['older-pending', 'ready'],
        ['newer-ready', 'ready'],
      ],
    );
    // The cover was a left-out item: it's the kept one now.
    assert.equal(
      plan.albums[0]?.coverItemId,
      plan.items.find((row) => row.legacyId === 'ready')?.id,
    );
  });

  it('dates each album by its last listed item, or when it was made', () => {
    const plan = planImport(
      data({
        albums: [
          album(),
          album({ _id: 'empty', slug: 'empty', _creationTime: T0 + 5 }),
        ],
        items: [
          item({ _creationTime: T0 + 100 }),
          item({
            _id: 'later',
            _creationTime: T0 + 900,
            status: 'failed',
            checksumCrc64nvme: 'BBBBBBBBBBB=',
          }),
        ],
      }),
    );
    const updated = (legacyId: string) =>
      plan.albumUpdatedAt.get(
        plan.albums.find((row) => row.legacyId === legacyId)?.id ?? '',
      );
    assert.deepEqual(updated('album1'), new Date(T0 + 100));
    assert.deepEqual(updated('empty'), new Date(T0 + 5));
    assert.deepEqual(
      plan.report.unprocessed.map((row) => row.why),
      ['processing failed: no error recorded'],
    );
  });

  it('refuses while janktm-service has work in Convex, or an item lacks a checksum', () => {
    const blocked = (overrides: Partial<ConvexAlbumExport>) =>
      assert.throws(() => planImport(data(overrides)), ImportBlockedError);
    blocked({
      uploads: [
        {
          _id: 'up',
          _creationTime: T0,
          albumId: 'album1',
          uploaderId: 'u',
          fileName: 'a.jpg',
          status: 'uploaded',
        },
      ],
    });
    blocked({
      tasks: [{ _id: 't', task: { kind: 'queue', itemId: 'item1' } }],
    });
    blocked({ items: [item({ checksumCrc64nvme: undefined })] });

    // Failed tasks and abandoned uploads are only reported.
    const plan = planImport(
      data({
        tasks: [
          {
            _id: 't',
            task: { kind: 'queue', itemId: 'item1' },
            failedAt: T0,
            error: 'x',
          },
        ],
        uploads: [
          {
            _id: 'up',
            _creationTime: T0,
            albumId: 'album1',
            uploaderId: 'u',
            fileName: 'a.jpg',
            status: 'uploading',
          },
        ],
      }),
    );
    assert.equal(plan.report.failedTasks.length, 1);
    assert.equal(plan.report.abandonedUploads, 1);
  });
});

describe('idsFor', () => {
  it('gives UUIDv7s that sort like the documents, ties within a millisecond included', () => {
    const docs = [
      { _id: 'c', _creationTime: T0 + 0.9 },
      { _id: 'a', _creationTime: T0 + 0.1 },
      { _id: 'd', _creationTime: T0 + 1 },
      { _id: 'b', _creationTime: T0 + 0.5 },
    ];
    const ids = idsFor(docs);
    const sorted = [...ids.entries()]
      .sort(([, x], [, y]) => (x < y ? -1 : 1))
      .map(([convexId]) => convexId);
    assert.deepEqual(sorted, ['a', 'b', 'c', 'd']);
    for (const [convexId, id] of ids) {
      assert.match(
        id,
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      // The first 48 bits are the millisecond it was made in.
      const ms = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
      assert.equal(ms, convexId === 'd' ? T0 + 1 : T0);
    }
  });
});
