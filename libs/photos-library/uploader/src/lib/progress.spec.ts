import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Progress } from './progress';

describe('Progress', () => {
  const speeds = (everyMs: number, times: number) => {
    const progress = new Progress({ files: 1, bytes: 1e9 }, 0);
    return Array.from({ length: times }, (_, i) => {
      // 1 MB a second, which is 8 Mbps.
      progress.onSent(1000 * everyMs);
      return /([\d.]+) Mbps/.exec(progress.line(0, (i + 1) * everyMs))?.[1];
    });
  };

  it('says how fast it is, however seldom it is asked', () => {
    assert.deepEqual(speeds(60_000, 3), ['8.0', '8.0', '8.0']);
    assert.equal(speeds(1000, 100).at(-1), '8.0');
  });
});
