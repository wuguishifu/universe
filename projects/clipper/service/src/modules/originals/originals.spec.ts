// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  clipOriginalStatus,
  decideDetect,
  decideEdit,
  detectStateOf,
  editStateOf,
  fitEdit,
  originalFilename,
  originalStatus,
} from './originals.ts';

const uploaded = {
  rawDeletedAt: null,
  rawKey: 'raw/abc.mp4',
  pipelineStage: 'ready' as const,
};
/** One the pipeline was never sent, e.g. as its owner has AI clips off. */
const unprocessed = { ...uploaded, pipelineStage: null };

describe('editStateOf', () => {
  it("is cutting until the clip job ends, which it doesn't until the cut is saved", () => {
    assert.equal(editStateOf('queued'), 'cutting');
    assert.equal(editStateOf('processing'), 'cutting');
    assert.equal(editStateOf('done'), 'done');
    assert.equal(editStateOf('failed'), 'failed');
    assert.equal(editStateOf('cancelled'), 'failed');
  });
});

describe('originalStatus', () => {
  it('is deleted once the original is, whatever else', () => {
    assert.equal(
      originalStatus(
        { rawDeletedAt: new Date(), pipelineStage: 'analyzing' },
        'cutting',
      ),
      'deleted',
    );
  });

  it('is processing while the pipeline runs, and ready once it ends or never started', () => {
    assert.equal(
      originalStatus({ ...uploaded, pipelineStage: 'proxying' }, null),
      'processing',
    );
    assert.equal(
      originalStatus({ ...uploaded, pipelineStage: 'cutting' }, null),
      'processing',
    );
    assert.equal(
      originalStatus({ ...uploaded, pipelineStage: 'nothing_found' }, null),
      'ready',
    );
    assert.equal(
      originalStatus({ ...uploaded, pipelineStage: 'failed' }, null),
      'ready',
    );
    assert.equal(
      originalStatus({ ...uploaded, pipelineStage: null }, null),
      'ready',
    );
  });

  it('is cutting while its cut by hand is, and ready again after it failed', () => {
    assert.equal(originalStatus(uploaded, 'cutting'), 'cutting');
    assert.equal(originalStatus(uploaded, 'failed'), 'ready');
  });
});

describe('decideEdit', () => {
  it('starts a first cut, and starts again after one failed', () => {
    assert.deepEqual(decideEdit(uploaded, null), { kind: 'start' });
    assert.deepEqual(decideEdit(uploaded, 'failed'), { kind: 'start' });
  });

  it('finds the cut being made rather than starting another', () => {
    assert.deepEqual(decideEdit(uploaded, 'cutting'), { kind: 'existing' });
  });

  it('refuses an original that is deleted, still in the pipeline, or already cut', () => {
    assert.deepEqual(
      decideEdit({ ...uploaded, rawDeletedAt: new Date() }, null),
      {
        kind: 'refuse',
        reason: 'deleted',
      },
    );
    assert.deepEqual(decideEdit({ ...uploaded, rawKey: null }, null), {
      kind: 'refuse',
      reason: 'deleted',
    });
    assert.deepEqual(
      decideEdit({ ...uploaded, pipelineStage: 'analyzing' }, null),
      {
        kind: 'refuse',
        reason: 'processing',
      },
    );
    assert.deepEqual(decideEdit(uploaded, 'done'), {
      kind: 'refuse',
      reason: 'already_cut',
    });
  });
});

describe('fitEdit', () => {
  it('keeps a cut within the original', () => {
    assert.deepEqual(fitEdit({ startSec: 5, endSec: 20 }, 60, 1), {
      startSec: 5,
      endSec: 20,
    });
  });

  it("pulls an end past the original's back to it", () => {
    assert.deepEqual(fitEdit({ startSec: 50, endSec: 60.04 }, 60, 1), {
      startSec: 50,
      endSec: 60,
    });
  });

  it('refuses a cut too short once it fits, or starting before the original', () => {
    assert.equal(fitEdit({ startSec: 59.5, endSec: 61 }, 60, 1), null);
    assert.equal(fitEdit({ startSec: 70, endSec: 80 }, 60, 1), null);
    assert.equal(fitEdit({ startSec: -1, endSec: 10 }, 60, 1), null);
  });
});

describe('originalFilename', () => {
  it('names it by game and recording time', () => {
    assert.equal(
      originalFilename('Valorant', '2026-12-08T21:41:37.101'),
      'Valorant 2026-12-08 21-41-37.mp4',
    );
  });

  it('does without either', () => {
    assert.equal(originalFilename(null, null), 'Recording.mp4');
    assert.equal(originalFilename('Valorant', null), 'Valorant.mp4');
  });

  it('replaces what file systems refuse', () => {
    assert.equal(originalFilename('A/B: "C"?', null), 'A_B_ _C__.mp4');
  });
});

describe('detectStateOf', () => {
  it('is detecting until analyze ends it, and failed if it was cancelled', () => {
    assert.equal(detectStateOf('queued'), 'detecting');
    assert.equal(detectStateOf('processing'), 'detecting');
    assert.equal(detectStateOf('done'), 'done');
    assert.equal(detectStateOf('failed'), 'failed');
    assert.equal(detectStateOf('cancelled'), 'failed');
  });
});

describe('originalStatus with auto detect', () => {
  it('is detecting while it looks, and ready once it is done or failed', () => {
    assert.equal(originalStatus(uploaded, null, 'detecting'), 'detecting');
    assert.equal(originalStatus(uploaded, null, 'done'), 'ready');
    assert.equal(originalStatus(uploaded, null, 'failed'), 'ready');
  });

  it('is processing, not detecting, for clipper-desktop', () => {
    assert.equal(clipOriginalStatus('detecting'), 'processing');
    assert.equal(clipOriginalStatus('cutting'), 'cutting');
  });
});

describe('decideEdit with auto detect', () => {
  it('refuses a cut while auto detect looks, and allows one after', () => {
    assert.deepEqual(decideEdit(uploaded, null, 'detecting'), {
      kind: 'refuse',
      reason: 'detecting',
    });
    assert.deepEqual(decideEdit(uploaded, null, 'done'), { kind: 'start' });
  });
});

describe('decideDetect', () => {
  it('starts a first detect, and starts again after one failed', () => {
    assert.deepEqual(decideDetect(unprocessed, null, null), { kind: 'start' });
    assert.deepEqual(decideDetect(unprocessed, null, 'failed'), {
      kind: 'start',
    });
    assert.deepEqual(decideDetect(unprocessed, 'failed', null), {
      kind: 'start',
    });
  });

  it('finds the one looking or done rather than paying for another', () => {
    assert.deepEqual(decideDetect(uploaded, null, 'detecting'), {
      kind: 'existing',
    });
    assert.deepEqual(decideDetect(uploaded, null, 'done'), {
      kind: 'existing',
    });
  });

  it('refuses an original that is deleted, being cut, or still in the pipeline', () => {
    assert.deepEqual(
      decideDetect({ ...uploaded, rawDeletedAt: new Date() }, null, null),
      { kind: 'refuse', reason: 'deleted' },
    );
    assert.deepEqual(decideDetect(uploaded, 'cutting', null), {
      kind: 'refuse',
      reason: 'cutting',
    });
    assert.deepEqual(
      decideDetect({ ...uploaded, pipelineStage: 'analyzing' }, null, null),
      { kind: 'refuse', reason: 'processing' },
    );
  });

  it('refuses an original already cut whose delete is still to finish', () => {
    assert.deepEqual(decideDetect(uploaded, 'done', null), {
      kind: 'refuse',
      reason: 'already_cut',
    });
  });

  it('refuses one too long to proxy, but only once nothing else refuses it', () => {
    assert.deepEqual(decideDetect(unprocessed, null, null, true), {
      kind: 'refuse',
      reason: 'too_long',
    });
    assert.deepEqual(decideDetect(uploaded, 'cutting', null, true), {
      kind: 'refuse',
      reason: 'cutting',
    });
    assert.deepEqual(decideDetect(uploaded, null, 'done', true), {
      kind: 'existing',
    });
  });

  it('refuses one the pipeline has been over, whatever it found', () => {
    for (const pipelineStage of ['ready', 'nothing_found'] as const) {
      for (const detect of [null, 'failed'] as const) {
        assert.deepEqual(
          decideDetect({ ...uploaded, pipelineStage }, null, detect),
          { kind: 'refuse', reason: 'processed' },
        );
      }
    }
  });

  it('is allowed when the pipeline failed or was cancelled', () => {
    for (const pipelineStage of ['failed', 'cancelled'] as const) {
      assert.deepEqual(
        decideDetect({ ...uploaded, pipelineStage }, null, null),
        { kind: 'start' },
      );
    }
  });
});
