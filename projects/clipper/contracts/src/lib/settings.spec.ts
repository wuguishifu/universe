// Run with `nx test clipper-contracts`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { processedClipSchema } from './pipeline.ts';
import {
  DEFAULT_CLIPPER_SETTINGS,
  updateClipperSettingsSchema,
} from './settings.ts';

describe('DEFAULT_CLIPPER_SETTINGS', () => {
  it('has uploads and AI clips off and indexing on until a user changes them', () => {
    assert.deepEqual(DEFAULT_CLIPPER_SETTINGS, {
      uploads: false,
      aiClips: false,
      indexing: true,
      defaultCutVisibility: 'private',
    });
  });
});

describe('updateClipperSettingsSchema', () => {
  it('takes any one setting', () => {
    assert.deepEqual(updateClipperSettingsSchema.parse({ aiClips: true }), {
      aiClips: true,
    });
    assert.deepEqual(
      updateClipperSettingsSchema.parse({ defaultCutVisibility: 'public' }),
      { defaultCutVisibility: 'public' },
    );
  });

  it('refuses a change of nothing', () => {
    assert.equal(updateClipperSettingsSchema.safeParse({}).success, false);
    assert.equal(
      updateClipperSettingsSchema.safeParse({ indexing: undefined }).success,
      false,
    );
  });

  it('refuses a setting of the wrong type', () => {
    assert.equal(
      updateClipperSettingsSchema.safeParse({ indexing: 'yes' }).success,
      false,
    );
  });
});

describe('processedClipSchema', () => {
  it('reads a clip sent through the pipeline', () => {
    const processed = processedClipSchema.parse({
      status: 'processing',
      clipJobId: 'j1',
      runId: 'r1',
      stage: 'proxying',
      queued: true,
    });
    assert.equal(processed.status, 'processing');
  });

  it('reads a clip whose owner has AI clips off, which has no clip job', () => {
    assert.deepEqual(processedClipSchema.parse({ status: 'ai_disabled' }), {
      status: 'ai_disabled',
    });
  });
});
