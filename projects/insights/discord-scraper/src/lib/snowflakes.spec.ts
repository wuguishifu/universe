// Run with `nx test insights-discord-scraper` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  compareSnowflakes,
  newestSnowflake,
  nextPageCursor,
  oldestSnowflake,
  snowflakeDate,
} from './snowflakes.ts';

// Past 2^53 (Number loses precision) and of different lengths (strings sort wrong).
const OLD = '999999999999999999';
const NEW = '1234567890123456789';
const NEWER = '1234567890123456790';

describe('compareSnowflakes', () => {
  it('orders by value, not as strings or floats', () => {
    assert.equal(compareSnowflakes(OLD, NEW), -1);
    assert.equal(compareSnowflakes(NEWER, NEW), 1);
    assert.equal(compareSnowflakes(NEW, NEW), 0);
  });
});

describe('newestSnowflake / oldestSnowflake', () => {
  it('finds the extremes in any order', () => {
    assert.equal(newestSnowflake([NEW, OLD, NEWER]), NEWER);
    assert.equal(oldestSnowflake([NEW, NEWER, OLD]), OLD);
    assert.equal(newestSnowflake([]), undefined);
  });
});

describe('nextPageCursor', () => {
  // Discord returns pages newest first either way.
  const page = [NEWER, NEW, OLD];

  it('pages backwards from the oldest message', () => {
    assert.equal(nextPageCursor('backward', page, 3), OLD);
  });

  it('pages forwards from the newest message', () => {
    assert.equal(nextPageCursor('forward', page, 3), NEWER);
  });

  it('stops after a short page', () => {
    assert.equal(nextPageCursor('backward', page, 100), null);
    assert.equal(nextPageCursor('forward', [], 100), null);
  });
});

describe('snowflakeDate', () => {
  it('reads the timestamp from the ID', () => {
    // Discord's documented example.
    assert.equal(
      snowflakeDate('175928847299117063').toISOString(),
      '2016-04-30T11:18:25.796Z',
    );
  });
});
