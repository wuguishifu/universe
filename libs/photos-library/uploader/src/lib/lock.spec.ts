import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { lock } from './lock';

describe('lock', () => {
  let dir = '';
  let folder = '';
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'uploader-lock-'));
    folder = path.join(dir, 'uploading');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("isn't given while another process has it, whose file is left alone", () => {
    lock(folder)();
    const other = spawn(process.execPath, [
      '-e',
      'setTimeout(() => {}, 60000)',
    ]);
    try {
      const theirs = path.join(folder, String(other.pid));
      writeFileSync(theirs, '');
      assert.throws(() => lock(folder), /Another upload is running/);
      assert.deepEqual(readdirSync(folder), [String(other.pid)]);
      assert.ok(existsSync(theirs));
    } finally {
      other.kill();
    }
  });

  it('is given once the process that had it has died, and can be released', () => {
    lock(folder)();
    const { pid } = spawnSync(process.execPath, ['-e', '']);
    writeFileSync(path.join(folder, String(pid)), '');
    const release = lock(folder);
    assert.deepEqual(readdirSync(folder), [String(process.pid)]);
    release();
    assert.deepEqual(readdirSync(folder), []);
  });
});
