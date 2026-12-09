// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { BacklogCut } from '../../store/index.store';

import { planBacklog } from './backlog.ts';

const at = new Date('2026-12-08T00:00:00Z');
const done = {
  queuedAt: null,
  failedAt: null,
  version: 1,
  text: 'hello',
  embedQueuedAt: null,
  embedQueuedHash: null,
  embedFailedAt: null,
};
const cut = (
  cutId: string,
  transcript: BacklogCut['transcript'],
  { embeddedHash = 'h' }: { embeddedHash?: string | null } = {},
): BacklogCut => ({ cutId, transcript, embeddedHash, currentHash: 'h' });

const backlog: BacklogCut[] = [
  cut('none', null),
  cut('transcribing', { ...done, text: null, version: null, queuedAt: at }),
  cut('transcript-failed', {
    ...done,
    text: null,
    version: null,
    failedAt: at,
  }),
  cut('old-version', { ...done, version: 0 }),
  cut('no-vector', done, { embeddedHash: null }),
  cut('renamed', done, { embeddedHash: 'old' }),
  cut('embedding', { ...done, embedQueuedAt: at }, { embeddedHash: null }),
  cut('embed-failed', { ...done, embedFailedAt: at }, { embeddedHash: null }),
  cut('ready', done),
];

describe('planBacklog', () => {
  it('transcribes missing, failed and old transcripts, and embeds missing, failed and stale vectors', () => {
    const plan = planBacklog(backlog, { transcriptVersion: 1 });
    assert.deepEqual(plan.transcribe, [
      'none',
      'transcript-failed',
      'old-version',
    ]);
    assert.deepEqual(plan.embed, ['no-vector', 'renamed', 'embed-failed']);
    assert.deepEqual(plan.counts, {
      transcribe: { missing: 1, failed: 1, stale: 1, requeued: 0 },
      embed: { missing: 1, failed: 1, stale: 1, requeued: 0 },
      inProgress: 2,
      ready: 1,
    });
  });

  it('queues what was already queued only when asked to', () => {
    const plan = planBacklog(backlog, { transcriptVersion: 1, requeue: true });
    assert.ok(plan.transcribe.includes('transcribing'));
    assert.ok(plan.embed.includes('embedding'));
    assert.equal(plan.counts.inProgress, 0);
    assert.equal(plan.counts.transcribe.requeued, 1);
    assert.equal(plan.counts.embed.requeued, 1);
  });

  it('limits how many cuts are queued, transcriptions first', () => {
    const two = planBacklog(backlog, { transcriptVersion: 1, limit: 2 });
    assert.deepEqual(two.transcribe, ['none', 'transcript-failed']);
    assert.deepEqual(two.embed, []);
    const four = planBacklog(backlog, { transcriptVersion: 1, limit: 4 });
    assert.equal(four.transcribe.length, 3);
    assert.deepEqual(four.embed, ['no-vector']);
  });
});
