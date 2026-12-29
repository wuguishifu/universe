// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CutFacts } from '../../store/cuts.store';

import { autoKeepAt, batchSize, cutProperties } from './keep-rules.ts';

const at = (hours: number) => new Date(Date.UTC(2026, 0, 1, hours));

describe('batchSize', () => {
  it('tries one until one has worked', () => {
    assert.equal(batchSize({ lastOkAt: null, lastFailedAt: null }, at(0)), 1);
    assert.equal(
      batchSize({ lastOkAt: at(0), lastFailedAt: null }, at(1)),
      100,
    );
  });

  it('stops for a while after a failure, then tries one', () => {
    const failing = { lastOkAt: at(0), lastFailedAt: at(1) };
    assert.equal(batchSize(failing, at(2)), 0);
    assert.equal(batchSize(failing, at(7)), 1);
    const neverWorked = { lastOkAt: null, lastFailedAt: at(1) };
    assert.equal(batchSize(neverWorked, at(2)), 0);
    assert.equal(batchSize(neverWorked, at(7)), 1);
  });

  it('goes on once one works again', () => {
    assert.equal(
      batchSize({ lastOkAt: at(2), lastFailedAt: at(1) }, at(3)),
      100,
    );
  });
});

describe('autoKeepAt', () => {
  it("is days after the cut was made, until it's kept", () => {
    const cut = { createdAt: at(0), keptAt: null };
    assert.deepEqual(autoKeepAt(cut, 7), at(7 * 24));
    assert.equal(autoKeepAt({ ...cut, keptAt: at(1) }, 7), null);
  });
});

describe('cutProperties', () => {
  const facts: CutFacts = {
    cutId: 'cut',
    clipJobId: 'job',
    runSource: 'auto',
    runOptions: { model: 'some-model' },
    promptVersion: 3,
    category: 'funny',
    confidence: 0.8,
    game: 'A game',
    durationSec: 12,
    visibility: 'private',
    createdAt: at(0),
    keptBy: null,
    backedUpAt: null,
  };

  it('says what the AI chose, and how old the cut is', () => {
    const properties = cutProperties(facts, at(2));
    assert.equal(properties.source, 'ai');
    assert.equal(properties.model, 'some-model');
    assert.equal(properties.promptVersion, 3);
    assert.equal(properties.confidence, 0.8);
    assert.equal(properties.ageSec, 2 * 60 * 60);
    assert.equal(properties.keptBy, null);
    assert.equal(properties.backedUp, false);
  });

  it('leaves that out for a cut made by hand', () => {
    const properties = cutProperties(
      {
        ...facts,
        runSource: 'edit',
        runOptions: { visibility: 'private' },
        promptVersion: 0,
        confidence: 1,
        keptBy: 'editor',
        backedUpAt: at(1),
      },
      at(2),
    );
    assert.equal(properties.source, 'editor');
    assert.equal(properties.model, null);
    assert.equal(properties.promptVersion, null);
    assert.equal(properties.confidence, null);
    assert.equal(properties.backedUp, true);
  });
});
