// Run with `nx test clipper-client` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  createEditSchema,
  type OriginalDetail,
} from '@projects/clipper-contracts';

import {
  aiCutsOf,
  canAutoDetect,
  formatCutRange,
  defaultRange,
  defaultTitle,
  formatRecordedAt,
  formatSize,
  formatTimecode,
  moveHandle,
  nudgeHandle,
  originalsHref,
  parseOriginalsView,
  suggestionRange,
  withoutAiCut,
} from './view.ts';

const params = (query: string) => new URLSearchParams(query);

describe('originals view', () => {
  it('reads the page and game', () => {
    assert.deepEqual(parseOriginalsView(params('page=3&game=Valorant')), {
      page: 3,
      game: 'Valorant',
    });
    assert.deepEqual(parseOriginalsView(params('page=x&game=')), {
      page: 1,
      game: undefined,
    });
  });

  it('leaves the defaults out of links', () => {
    assert.equal(originalsHref('/originals', { page: 1 }), '/originals');
    assert.equal(
      originalsHref('/originals', { page: 2, game: 'Apex Legends' }),
      '/originals?game=Apex+Legends&page=2',
    );
  });
});

describe('defaultRange', () => {
  it('takes the middle half', () => {
    assert.deepEqual(defaultRange(100), { startSec: 25, endSec: 75 });
  });

  it('takes all of an original too short for that', () => {
    assert.deepEqual(defaultRange(1.5), { startSec: 0, endSec: 1.5 });
  });
});

describe('moveHandle', () => {
  const range = { startSec: 10, endSec: 20 };

  it('moves one handle and leaves the other', () => {
    assert.deepEqual(moveHandle(range, 'start', 5, 60), {
      startSec: 5,
      endSec: 20,
    });
    assert.deepEqual(moveHandle(range, 'end', 30, 60), {
      startSec: 10,
      endSec: 30,
    });
  });

  it('keeps the handles inside the original', () => {
    assert.equal(moveHandle(range, 'start', -4, 60).startSec, 0);
    assert.equal(moveHandle(range, 'end', 99, 60).endSec, 60);
  });

  it('keeps the cut at least a second long', () => {
    assert.equal(moveHandle(range, 'start', 25, 60).startSec, 19);
    assert.equal(moveHandle(range, 'end', 3, 60).endSec, 11);
  });

  it('makes a shortest cut the service takes, whatever the rounding', () => {
    // 1.9 - 0.9 is 0.9999999999999999.
    const shortest = moveHandle({ startSec: 0.9, endSec: 5 }, 'end', 0, 60);
    const edit = {
      ...shortest,
      title: 'Clip',
      category: 'other',
      visibility: 'private',
    };
    assert.equal(createEditSchema.safeParse(edit).success, true);
  });
});

describe('nudgeHandle', () => {
  it('moves a handle by a step, as moveHandle keeps it', () => {
    const range = { startSec: 10, endSec: 20 };
    assert.equal(nudgeHandle(range, 'start', -1, 60).startSec, 9);
    assert.equal(nudgeHandle(range, 'end', 1 / 60, 60).endSec, 20 + 1 / 60);
    assert.equal(nudgeHandle(range, 'start', 30, 60).startSec, 19);
  });
});

describe('defaultTitle', () => {
  it('names the game and when it was recorded, as written', () => {
    assert.equal(
      defaultTitle('Valorant', '2026-12-08T21:41:37'),
      'Valorant Dec 8, 9:41 PM',
    );
  });

  it('falls back to "Clip", and to no time', () => {
    assert.equal(
      defaultTitle(null, '2026-01-02T09:05:00'),
      'Clip Jan 2, 9:05 AM',
    );
    assert.equal(defaultTitle('Valorant', null), 'Valorant');
    assert.equal(formatRecordedAt('yesterday'), null);
  });
});

describe('formatting', () => {
  it('formats times to the hundredth', () => {
    assert.equal(formatTimecode(0), '0:00.00');
    assert.equal(formatTimecode(83.456), '1:23.46');
    assert.equal(formatTimecode(59.999), '1:00.00');
  });

  it('formats sizes', () => {
    assert.equal(formatSize(2.4 * 1024 ** 3), '2.4 GB');
    assert.equal(formatSize(812 * 1024 ** 2), '812 MB');
    assert.equal(formatSize(10), '1 MB');
  });
});

describe('suggestionRange', () => {
  it('takes a suggestion within the original as it is', () => {
    assert.deepEqual(suggestionRange({ startSec: 12, endSec: 20 }, 60), {
      startSec: 12,
      endSec: 20,
    });
  });

  it('pulls a suggestion past the end back into the original', () => {
    assert.deepEqual(suggestionRange({ startSec: 50, endSec: 70 }, 60), {
      startSec: 50,
      endSec: 60,
    });
  });

  it('makes a too-short suggestion a cut the editor can make', () => {
    assert.deepEqual(suggestionRange({ startSec: 10, endSec: 10.2 }, 60), {
      startSec: 10,
      endSec: 11,
    });
    assert.deepEqual(suggestionRange({ startSec: 59.8, endSec: 60 }, 60), {
      startSec: 59,
      endSec: 60,
    });
  });
});

describe('canAutoDetect', () => {
  const original = {
    status: 'ready',
    aiCutCount: 0,
    detectState: null,
  } as const;

  it('is for originals the pipeline cut nothing from, not yet detected or failed', () => {
    assert.equal(canAutoDetect(original), true);
    assert.equal(canAutoDetect({ ...original, detectState: 'failed' }), true);
  });

  it('is not for one already detected, being detected, cut by the pipeline, or busy', () => {
    assert.equal(canAutoDetect({ ...original, detectState: 'done' }), false);
    assert.equal(canAutoDetect({ ...original, status: 'detecting' }), false);
    assert.equal(canAutoDetect({ ...original, aiCutCount: 2 }), false);
    assert.equal(canAutoDetect({ ...original, status: 'processing' }), false);
  });
});

describe("an original's cuts", () => {
  const original: OriginalDetail = {
    clipId: 'clip-1',
    game: 'Valorant',
    recordedAt: null,
    durationSec: 120,
    sizeBytes: 1,
    thumbnailUrl: null,
    aiCutCount: 2,
    status: 'ready',
    detectState: null,
    detect: null,
    edit: null,
    defaultVisibility: 'private',
    aiCuts: [
      { cutId: 'a', title: 'Killcam', startSec: 10, endSec: 25 },
      { cutId: 'b', title: 'Ace', startSec: 105, endSec: 120 },
    ],
  };

  it('draws them on the timeline by their cut IDs', () => {
    assert.deepEqual(aiCutsOf(original), [
      { id: 'a', title: 'Killcam', startSec: 10, endSec: 25 },
      { id: 'b', title: 'Ace', startSec: 105, endSec: 120 },
    ]);
  });

  it('says where one is', () => {
    assert.equal(
      formatCutRange({ startSec: 105, endSec: 120 }),
      '1:45.00–2:00.00',
    );
  });

  it('leaves a deleted one out, and counts one fewer', () => {
    const after = withoutAiCut(original, 'a');
    assert.deepEqual(
      after.aiCuts.map((cut) => cut.cutId),
      ['b'],
    );
    assert.equal(after.aiCutCount, 1);
    assert.equal(withoutAiCut(original, 'missing'), original);
  });
});
