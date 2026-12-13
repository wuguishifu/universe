// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  displayTitle,
  formatBytes,
  formatCount,
  formatDateRange,
  formatDuration,
  fromDateInput,
  toDateInput,
} from './format';

describe('displayTitle', () => {
  it('drops a leading date', () => {
    assert.equal(displayTitle('2022-06-12 GRADUATION!'), 'GRADUATION!');
    assert.equal(displayTitle('2022-06_Beach'), 'Beach');
  });

  it('keeps a title that is only a date', () => {
    assert.equal(displayTitle('2022-06-12'), '2022-06-12');
  });
});

describe('date inputs', () => {
  it('round-trips a day', () => {
    const at = fromDateInput('2024-02-29');
    assert.notEqual(at, null);
    assert.equal(toDateInput(at ?? 0), '2024-02-29');
  });

  it('refuses impossible and partial dates', () => {
    assert.equal(fromDateInput('2026-02-31'), null);
    assert.equal(fromDateInput('2026-02'), null);
    assert.equal(fromDateInput(''), null);
  });
});

describe('formatDuration', () => {
  it('formats minutes and hours', () => {
    assert.equal(formatDuration(7_000), '0:07');
    assert.equal(formatDuration(754_000), '12:34');
    assert.equal(formatDuration(3_723_000), '1:02:03');
  });
});

describe('formatBytes', () => {
  it('uses decimal units', () => {
    assert.equal(formatBytes(999), '999 B');
    assert.equal(formatBytes(1_500), '1.5 KB');
    assert.equal(formatBytes(25_000_000), '25 MB');
  });
});

describe('formatCount', () => {
  it('pluralizes', () => {
    assert.equal(formatCount(1, 'item'), '1 item');
    assert.equal(formatCount(1200, 'item'), `${(1200).toLocaleString()} items`);
  });
});

describe('formatDateRange', () => {
  const start = new Date(2022, 5, 12, 12).getTime();
  const end = new Date(2022, 5, 14, 12).getTime();
  const expected = (at: number) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(at);

  it('has nothing without a start', () => {
    assert.equal(formatDateRange(null, null), null);
  });

  it('is one day when there is no end', () => {
    assert.equal(formatDateRange(start, null), expected(start));
  });

  it('writes out both days where formatRange is missing (Hermes)', (t) => {
    const prototype = Intl.DateTimeFormat.prototype;
    const formatRange = Reflect.get(prototype, 'formatRange');
    Reflect.deleteProperty(prototype, 'formatRange');
    t.after(() => Reflect.set(prototype, 'formatRange', formatRange));

    assert.equal(
      formatDateRange(start, end),
      `${expected(start)} – ${expected(end)}`,
    );
    assert.equal(formatDateRange(start, start), expected(start));
  });
});
