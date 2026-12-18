// Run with `nx test photos-uploader` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { scan, toUnits } from './scan';

describe('scan', () => {
  let root = '';
  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'uploader-scan-'));
    const files = [
      'a/IMG_1.HEIC',
      'a/IMG_1.MOV',
      'a/IMG_1.AAE',
      'a/.hidden.jpg',
      'a/._IMG_1.HEIC',
      'b/IMG_1.MOV',
      'b/IMG_2.jpg',
      'b/notes.txt',
      'Trip.photoslibrary/originals/1.heic',
    ];
    for (const file of files) {
      const to = path.join(root, file);
      await mkdir(path.dirname(to), { recursive: true });
      await writeFile(to, 'x');
    }
    await writeFile(path.join(root, 'b/empty.jpg'), '');
  });
  after(() => rm(root, { recursive: true, force: true }));

  it('finds photos and videos, counting what it leaves out', async () => {
    const { files, skipped, libraries } = await scan([root]);
    assert.deepEqual(
      files.map((file) => path.relative(root, file.path)),
      ['a/IMG_1.HEIC', 'a/IMG_1.MOV', 'b/IMG_1.MOV', 'b/IMG_2.jpg'],
    );
    assert.deepEqual([...skipped].sort(), [
      ['.aae', 1],
      ['.txt', 1],
      ['empty', 1],
    ]);
    assert.deepEqual(libraries, [path.join(root, 'Trip.photoslibrary')]);
  });

  it('finds a file once when its folder is given twice', async () => {
    const { files } = await scan([root, path.join(root, 'a/IMG_1.HEIC')]);
    assert.equal(files.length, 4);
  });

  it('pairs Live Photos within a folder only', async () => {
    const { files } = await scan([root]);
    assert.deepEqual(
      toUnits(files).map((unit) =>
        unit.map((file) => path.relative(root, file.path)),
      ),
      [['a/IMG_1.HEIC', 'a/IMG_1.MOV'], ['b/IMG_1.MOV'], ['b/IMG_2.jpg']],
    );
  });
});
