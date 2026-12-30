// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { countsByMonth, monthStarts, startOfMonth } from './months.ts';

const start = (month: string, timeZone: string) =>
  startOfMonth(month, timeZone).toISOString();

describe('startOfMonth', () => {
  it('is midnight there', () => {
    assert.equal(start('2025-12', 'UTC'), '2025-12-01T00:00:00.000Z');
    assert.equal(
      start('2025-12', 'America/Los_Angeles'),
      '2025-12-01T08:00:00.000Z',
    );
    assert.equal(
      start('2025-07', 'America/Los_Angeles'),
      '2025-07-01T07:00:00.000Z',
    );
    assert.equal(start('2025-12', 'Asia/Tokyo'), '2025-11-30T15:00:00.000Z');
  });

  it('knows the names browsers have that Postgres may not', () => {
    assert.equal(start('2025-12', 'Asia/Calcutta'), '2025-11-30T18:30:00.000Z');
    assert.equal(start('2025-12', 'US/Pacific'), '2025-12-01T08:00:00.000Z');
  });

  it('is 1:00 when the clocks skip midnight', () => {
    assert.equal(
      start('2017-10', 'America/Asuncion'),
      '2017-10-01T04:00:00.000Z',
    );
  });

  it('is the first midnight when the clocks go back over it', () => {
    assert.equal(
      start('2020-11', 'America/Havana'),
      '2020-11-01T04:00:00.000Z',
    );
  });
});

describe('monthStarts', () => {
  it('goes over the end of a year, by the months there', () => {
    const months = monthStarts(
      {
        // Still November in Los Angeles.
        from: new Date('2024-12-01T03:00:00Z'),
        to: new Date('2025-01-15T00:00:00Z'),
      },
      'America/Los_Angeles',
    );
    assert.deepEqual(
      months.map(({ month }) => month),
      ['2024-11', '2024-12', '2025-01', '2025-02'],
    );
  });
});

describe('countsByMonth', () => {
  it('is newest first, without anything before or after the months', () => {
    const time = new Date('2025-01-10T00:00:00Z');
    const months = monthStarts({ from: time, to: time }, 'UTC');
    assert.deepEqual(
      countsByMonth(
        [
          { number: 0, count: 5 },
          { number: 1, count: 7 },
          { number: 2, count: 9 },
        ],
        months,
      ),
      [{ month: '2025-01', count: 7 }],
    );
  });
});
