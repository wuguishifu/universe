// Run with `nx test convex-app` (Node's built-in test runner; Node strips the types). Lives outside
// convex/ so Convex doesn't try to bundle it.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Doc, Id, TableNames } from '../convex/_generated/dataModel';
import {
  cutKeys,
  cutRow,
  medalRecordedAt,
  toListedCut,
} from '../convex/clipper/cutRows.ts';

/** A made-up document ID: these functions only pass IDs along. */
function id<T extends TableNames>(value: string): Id<T> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return value as Id<T>;
}

const clip = {
  _id: id<'clipperClips'>('clip1'),
  userId: id<'users'>('user1'),
  game: 'ARC Raiders',
  recordedAt: '2026-01-04T20:36:37.101',
};
const job = {
  _id: id<'clipperClipJobs'>('job1'),
  runId: id<'clipperRuns'>('run1'),
};
const segment: Parameters<typeof cutRow>[0]['segment'] = {
  startSec: 10,
  endSec: 20,
  title: 'bro landed straight on his face',
  category: 'funny',
  confidence: 0.8,
  reasoning: 'The teammate lands on them.',
};

describe('cutKeys', () => {
  it("matches clipper-service's createCutS3Key, createCutThumbnailS3Key and createCutEmbedS3Key", () => {
    assert.deepEqual(cutKeys('clip1', 'run1', 2), {
      video: 'cuts/clip1/run1/2.mp4',
      thumbnail: 'cuts/clip1/run1/2.jpg',
      embed: 'cuts/clip1/run1/2-embed.mp4',
    });
  });
});

describe('cutRow', () => {
  it("copies what the clip's owner lists cuts by, and drops the reasoning", () => {
    const row = cutRow({
      clip,
      job,
      index: 0,
      segment,
      visibility: 'private',
      made: { bucket: 'clipper' },
    });
    assert.equal(row.userId, clip.userId);
    assert.equal(row.game, clip.game);
    assert.equal(row.recordedAt, clip.recordedAt);
    assert.equal(row.runId, job.runId);
    assert.equal(row.title, segment.title);
    assert.equal(row.visibilityVersion, 0);
    assert.ok(!('reasoning' in row));
  });

  it("puts a cut that isn't made yet where clipper-service would have, with no size", () => {
    const row = cutRow({
      clip,
      job,
      index: 1,
      segment,
      visibility: 'public',
      made: { bucket: 'clipper' },
    });
    assert.deepEqual(row.video, {
      bucket: 'clipper',
      key: 'cuts/clip1/run1/1.mp4',
    });
    assert.deepEqual(row.thumbnail, {
      bucket: 'clipper',
      key: 'cuts/clip1/run1/1.jpg',
    });
    assert.equal(row.sizeBytes, undefined);
    assert.ok(!('embed' in row));
    assert.equal(row.visibility, 'public');
  });

  it("keeps a made cut's files and what probing it found", () => {
    const row = cutRow({
      clip: { _id: clip._id },
      job,
      index: 0,
      segment,
      visibility: 'private',
      made: {
        file: {
          index: 0,
          bucket: 'clipper',
          key: 'cuts/clip1/run1/0.mp4',
          sizeBytes: 1024,
          durationSec: 11,
          width: 2560,
          height: 1440,
          thumbnail: { bucket: 'clipper', key: 'cuts/clip1/run1/0.jpg' },
          embed: {
            bucket: 'clipper',
            key: 'cuts/clip1/run1/0-embed.mp4',
            sizeBytes: 256,
            width: 1280,
            height: 720,
          },
        },
      },
    });
    assert.equal(row.sizeBytes, 1024);
    assert.equal(row.embed?.key, 'cuts/clip1/run1/0-embed.mp4');
    assert.equal(row.embed?.height, 720);
    assert.equal(row.width, 2560);
    assert.equal(row.height, 1440);
    assert.equal(row.thumbnail.key, 'cuts/clip1/run1/0.jpg');
    // A clip without an owner, game or time leaves them out rather than writing undefined.
    assert.ok(!('userId' in row));
    assert.ok(!('game' in row));
  });
});

describe('cutRow without a thumbnail', () => {
  it('points where clipper-service would have put one', () => {
    const row = cutRow({
      clip,
      job,
      index: 2,
      segment,
      visibility: 'private',
      made: {
        file: {
          index: 2,
          bucket: 'clipper',
          key: 'cuts/clip1/run1/2.mp4',
          sizeBytes: 1024,
        },
      },
    });
    assert.deepEqual(row.thumbnail, {
      bucket: 'clipper',
      key: 'cuts/clip1/run1/2.jpg',
    });
  });
});

describe('toListedCut', () => {
  const row = cutRow({
    clip,
    job,
    index: 0,
    segment,
    visibility: 'private',
    made: { bucket: 'clipper' },
  });
  const doc: Doc<'clipperCuts'> = {
    ...row,
    _id: id<'clipperCuts'>('cut1'),
    _creationTime: 0,
  };

  it("leaves out a cut whose file isn't made yet", () => {
    assert.equal(toListedCut(doc), null);
  });

  it('lists a made cut by its ID, with its file', () => {
    const listed = toListedCut({ ...doc, sizeBytes: 2048 });
    assert.equal(listed?.cutId, 'cut1');
    assert.equal(listed?.key, 'cuts/clip1/run1/0.mp4');
    assert.equal(listed?.sizeBytes, 2048);
  });
});

describe('medalRecordedAt', () => {
  it("reads Medal's timestamps, with or without milliseconds", () => {
    assert.equal(
      medalRecordedAt(
        '/clips/ARC Raiders/MedalTVARCRaiders20251223200619004.mp4',
      ),
      '2025-12-23T20:06:19.004',
    );
    assert.equal(
      medalRecordedAt('/clips/Among Us/MedalTVAmongUs20230429001022.mp4'),
      '2023-04-29T00:10:22',
    );
  });

  it("isn't thrown by a game name ending in a digit, or a suffix", () => {
    assert.equal(
      medalRecordedAt(
        '/clips/Overwatch 2/MedalTVOverwatch220251105222944-1762411339.mp4',
      ),
      '2025-11-05T22:29:44',
    );
    assert.equal(
      medalRecordedAt(
        '/clips/Overwatch 2/MedalTVOverwatch220251105222944123.mp4',
      ),
      '2025-11-05T22:29:44.123',
    );
  });

  it("knows nothing of other names, or dates that don't exist", () => {
    assert.equal(medalRecordedAt('C:\\Clips\\clip.mp4'), undefined);
    assert.equal(
      medalRecordedAt('/clips/MedalTVGame20251340200619.mp4'),
      undefined,
    );
  });
});
