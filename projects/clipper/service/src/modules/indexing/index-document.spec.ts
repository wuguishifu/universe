// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  embedJobId,
  hashDocument,
  indexDocument,
  type IndexState,
  indexStatus,
  transcriptionPrompt,
  transcriptJobId,
} from './index-document.ts';

const parts = {
  game: 'Deep Rock Galactic',
  title: 'Barrel kick into the drop pod',
  reasoning:
    'The player kicks a barrel across the cave and it lands in the pod.',
  transcript: ' No way, it went in! ',
};

describe('indexDocument', () => {
  it('puts the game, title, reasoning and transcript on their own lines', () => {
    assert.equal(
      indexDocument(parts),
      [
        'Game: Deep Rock Galactic',
        'Title: Barrel kick into the drop pod',
        'What happens: The player kicks a barrel across the cave and it lands in the pod.',
        'Transcript: No way, it went in!',
      ].join('\n'),
    );
  });

  it('leaves out a missing game and reasoning, and says when nobody speaks', () => {
    assert.equal(
      indexDocument({ ...parts, game: null, reasoning: ' ', transcript: '  ' }),
      'Title: Barrel kick into the drop pod\nTranscript: (nobody speaks)',
    );
  });
});

describe('hashDocument', () => {
  it('changes with the text and stays the same for the same text', () => {
    const document = indexDocument(parts);
    assert.equal(hashDocument(document), hashDocument(indexDocument(parts)));
    assert.notEqual(
      hashDocument(document),
      hashDocument(indexDocument({ ...parts, title: 'Renamed' })),
    );
    assert.match(hashDocument(document), /^[0-9a-f]{64}$/);
  });
});

describe('transcriptionPrompt', () => {
  it("names the game, or there's none", () => {
    assert.equal(transcriptionPrompt('Valorant'), 'Valorant gameplay.');
    assert.equal(transcriptionPrompt(null), undefined);
  });
});

describe('job IDs', () => {
  it('differ by attempt and step, and have no colons (BullMQ refuses them)', () => {
    const cutId = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const ids = [
      transcriptJobId(cutId, 1),
      transcriptJobId(cutId, 2),
      embedJobId(cutId, 1),
    ];
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.doesNotMatch(id, /:/);
  });
});

describe('indexStatus', () => {
  const at = new Date('2026-12-08T00:00:00Z');
  const transcribed = {
    queuedAt: null,
    failedAt: null,
    text: 'hello',
    embedQueuedAt: null,
    embedFailedAt: null,
  };
  const cases: [string, IndexState, string][] = [
    ['no row', { transcript: null, embedded: false }, 'not_indexed'],
    [
      'transcription queued',
      {
        transcript: { ...transcribed, text: null, queuedAt: at },
        embedded: false,
      },
      'transcribing',
    ],
    [
      'transcribed again while it has a vector',
      { transcript: { ...transcribed, queuedAt: at }, embedded: true },
      'transcribing',
    ],
    [
      'transcription failed',
      {
        transcript: { ...transcribed, text: null, failedAt: at },
        embedded: false,
      },
      'failed',
    ],
    [
      'transcribed again and failed, but its earlier transcript is embedded',
      { transcript: { ...transcribed, failedAt: at }, embedded: true },
      'ready',
    ],
    [
      'transcribed again and failed, then renamed',
      {
        transcript: { ...transcribed, failedAt: at, embedQueuedAt: at },
        embedded: true,
      },
      'indexing',
    ],
    [
      'embedding queued',
      { transcript: { ...transcribed, embedQueuedAt: at }, embedded: false },
      'indexing',
    ],
    [
      'embedding failed',
      { transcript: { ...transcribed, embedFailedAt: at }, embedded: false },
      'failed',
    ],
    ['embedded', { transcript: transcribed, embedded: true }, 'ready'],
    [
      'transcribed, nothing queued, no vector from the current model',
      { transcript: transcribed, embedded: false },
      'not_indexed',
    ],
  ];
  for (const [name, state, expected] of cases) {
    it(name, () => assert.equal(indexStatus(state), expected));
  }
});
