// Run with `nx test photos-uploader` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { scan, toUnits, unsentOf } from './scan';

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
    assert.deepEqual(
      [...skipped]
        .map(([reason, paths]) => [
          reason,
          paths.map((file) => path.relative(root, file)),
        ])
        .sort(),
      [
        ['.aae', ['a/IMG_1.AAE']],
        ['.txt', ['b/notes.txt']],
        ['empty', ['b/empty.jpg']],
      ],
    );
    assert.deepEqual(libraries, [path.join(root, 'Trip.photoslibrary')]);
  });

  it('finds a file once when its folder is given twice', async () => {
    const { files } = await scan([root, path.join(root, 'a/IMG_1.HEIC')]);
    assert.equal(files.length, 4);
  });

  it('leaves out a file the service would refuse for its size', async () => {
    const big = path.join(root, 'big/huge.mov');
    await mkdir(path.dirname(big));
    await writeFile(big, '');
    // Sparse, so it takes no space.
    await truncate(big, 16 * 1024 ** 3 + 1);
    const { files, skipped } = await scan([path.dirname(big)]);
    assert.deepEqual(files, []);
    assert.deepEqual([...skipped], [['over 16 GiB', [big]]]);
    await rm(path.dirname(big), { recursive: true });
  });

  // Root can read anything.
  const skip = process.getuid?.() === 0;
  it(
    "goes on past a folder it can't read, but not one it was asked for",
    { skip },
    async () => {
      const secret = path.join(root, 'c/secret');
      await mkdir(secret, { recursive: true });
      await writeFile(path.join(root, 'c/1.jpg'), 'x');
      await chmod(secret, 0o000);
      try {
        const { files, skipped } = await scan([path.join(root, 'c')]);
        assert.deepEqual(
          files.map(({ name }) => name),
          ['1.jpg'],
        );
        assert.deepEqual([...skipped], [['unreadable', [secret]]]);
        await assert.rejects(scan([secret]));
        await assert.rejects(scan([path.join(root, 'nowhere')]));
      } finally {
        await chmod(secret, 0o700);
        await rm(path.join(root, 'c'), { recursive: true });
      }
    },
  );

  it('pairs Live Photos within a folder only', async () => {
    assert.deepEqual(
      toUnits(await scan([root])).units.map(({ files }) =>
        files.map((file) => path.relative(root, file.path)),
      ),
      [['a/IMG_1.HEIC', 'a/IMG_1.MOV'], ['b/IMG_1.MOV'], ['b/IMG_2.jpg']],
    );
  });
});

describe('toUnits', () => {
  const at = (file: string) => ({
    path: file,
    name: path.basename(file),
    size: 1,
    mtimeMs: 1,
  });
  const group = (files: string[], sidecars: string[]) => {
    const { units, unmatched } = toUnits({
      files: files.map(at),
      sidecars: sidecars.map(at),
    });
    return {
      units: units.map((unit) =>
        [...unit.files, ...unit.sidecars].map((file) => file.path),
      ),
      unmatched: unmatched.map((file) => file.path),
    };
  };

  it('puts sidecars with their files, within a folder', () => {
    assert.deepEqual(
      group(
        ['a/1.HEIC', 'a/1.MOV', 'a/2.png', 'b/2.png', 'b/3.jpg'],
        ['a/1.xmp', 'a/2.xmp', 'b/3.jpg.xmp', 'b/4.xmp'],
      ),
      {
        units: [
          ['a/1.HEIC', 'a/1.MOV', 'a/1.xmp'],
          ['a/2.png', 'a/2.xmp'],
          ['b/2.png'],
          ['b/3.jpg', 'b/3.jpg.xmp'],
        ],
        unmatched: ['b/4.xmp'],
      },
    );
  });

  it("doesn't guess which of two files a sidecar is about", () => {
    assert.deepEqual(group(['a/1.jpg', 'a/1.png'], ['a/1.xmp']), {
      units: [['a/1.jpg'], ['a/1.png']],
      unmatched: ['a/1.xmp'],
    });
  });

  it('leaves out what was sent, and a sidecar that no longer says whose it is', () => {
    const [unit] = toUnits({
      files: ['1.HEIC', '1.MOV'].map(at),
      sidecars: ['1.xmp', '1.MOV.xmp'].map(at),
    }).units;
    assert.ok(unit);
    const left = (...sent: string[]) => {
      const rest = unsentOf(unit, ({ name }) => sent.includes(name));
      return rest && [...rest.files, ...rest.sidecars].map((file) => file.name);
    };
    assert.deepEqual(left(), ['1.HEIC', '1.MOV', '1.xmp', '1.MOV.xmp']);
    assert.deepEqual(left('1.HEIC'), ['1.MOV', '1.MOV.xmp']);
    assert.deepEqual(left('1.MOV'), ['1.HEIC']);
    assert.equal(left('1.HEIC', '1.MOV'), null);
  });
});
