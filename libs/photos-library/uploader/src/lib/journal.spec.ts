import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Journal, type JournalRecord, settle } from './journal';

const FILE = { path: '/p/1.jpg', name: '1.jpg', size: 10, mtimeMs: 5 };
const SENT: JournalRecord = {
  path: FILE.path,
  size: FILE.size,
  mtimeMs: FILE.mtimeMs,
  state: 'sent',
  uploadId: 'u1',
};

describe('Journal', () => {
  let dir = '';
  let file = '';
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'uploader-journal-'));
    file = path.join(dir, 'album/journal.jsonl');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('remembers sent files, but not ones that changed or failed', () => {
    new Journal(file).add(SENT);
    const journal = new Journal(file);
    assert.equal(journal.has(FILE), true);
    assert.equal(journal.has({ ...FILE, size: 11 }), false);
    assert.equal(journal.has({ ...FILE, mtimeMs: 6 }), false);
    journal.add({ ...SENT, state: 'failed', error: 'no' });
    assert.equal(new Journal(file).has(FILE), false);
  });

  it('survives a line that was cut off', () => {
    new Journal(file).add(SENT);
    appendFileSync(file, '{"path":"/p/2.jp');
    const journal = new Journal(file);
    journal.add({ ...SENT, path: '/p/3.jpg' });
    assert.deepEqual(
      new Journal(file).all().map((record) => record.path),
      ['/p/1.jpg', '/p/3.jpg'],
    );
  });
});

describe('settle', () => {
  const uploadId = 'u1';

  it('waits while a file is processed, or its processing failed', () => {
    assert.equal(settle(SENT, { uploadId, state: 'processing' }), null);
    assert.equal(
      settle(SENT, {
        uploadId,
        state: 'failed',
        stage: 'processing',
        error: 'ffmpeg',
      }),
      null,
    );
  });

  it('sends again what never became an item, but not what was deleted', () => {
    const failed = { uploadId, state: 'failed', stage: 'upload' } as const;
    assert.equal(
      settle(SENT, { ...failed, error: 'It expired' })?.state,
      'failed',
    );
    assert.equal(
      settle(SENT, { ...failed, error: 'Removed' })?.state,
      'removed',
    );
    assert.equal(settle(SENT, undefined)?.state, 'failed');
  });
});
