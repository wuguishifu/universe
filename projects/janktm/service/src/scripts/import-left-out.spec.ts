// Run with `nx test janktm-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseLeftOutObjects, ReportParseError } from './import-left-out.ts';

const OUTPUT = `Database: localhost/universe
Export: 2 albums, 5 items, 0 uploads, 0 tasks

Duplicates, not imported: delete their objects by hand (1):
  trip/IMG_1.HEIC (kx1)
    originals/Trip 2024/IMG_1.HEIC
    derived/kx1/abc/thumb.webp
    backups/kx1/IMG_1.HEIC (backup)

Same file as an earlier item of their album, not imported: delete their objects by hand (2):
  beach/IMG 2 (copy).JPG (kx2, kept kx3)
    originals/Beach Day/Steven’s photos/IMG 2 (copy).JPG
  beach/IMG_4.JPG (kx4, kept kx3)
    originals/Beach Day/IMG_4.JPG
    derived/kx4/def/display.webp

To reprocess (1):
  01a2 random/IMG_8.HEIC: processing failed

Postgres matches the export.
`;

describe('parseLeftOutObjects', () => {
  it('reads both sections, keeping keys whole', () => {
    const parsed = parseLeftOutObjects(OUTPUT);
    assert.equal(parsed.items, 3);
    assert.deepEqual(parsed.objects, [
      { bucket: 'originals', key: 'Trip 2024/IMG_1.HEIC' },
      { bucket: 'derived', key: 'kx1/abc/thumb.webp' },
      {
        bucket: 'originals',
        key: 'Beach Day/Steven’s photos/IMG 2 (copy).JPG',
      },
      { bucket: 'originals', key: 'Beach Day/IMG_4.JPG' },
      { bucket: 'derived', key: 'kx4/def/display.webp' },
    ]);
  });

  it('sets backup copies apart', () => {
    assert.deepEqual(parseLeftOutObjects(OUTPUT).backups, [
      { bucket: 'backups', key: 'kx1/IMG_1.HEIC' },
    ]);
  });

  it('ignores the rest of the output', () => {
    const parsed = parseLeftOutObjects(OUTPUT.split('\n\nDuplicates')[0] ?? '');
    assert.deepEqual(parsed, { items: 0, objects: [], backups: [] });
  });

  it('refuses a section whose count is off (a cut-off copy)', () => {
    const cut = OUTPUT.replace(
      `  beach/IMG_4.JPG (kx4, kept kx3)
    originals/Beach Day/IMG_4.JPG
    derived/kx4/def/display.webp
`,
      '',
    );
    assert.throws(() => parseLeftOutObjects(cut), ReportParseError);
  });

  it('refuses an object that is not bucket/key', () => {
    assert.throws(
      () => parseLeftOutObjects(OUTPUT.replace('derived/kx4', '/kx4')),
      ReportParseError,
    );
  });
});
