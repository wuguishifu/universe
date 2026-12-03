// Run with `nx test insights-discord-scraper` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  cutConversation,
  cutSession,
  isWindowLine,
  lastSessionStart,
  renderBody,
  type ReplyTarget,
  SESSION_GAP_MS,
  splitSessions,
  WINDOW_MAX_MESSAGES,
  WINDOW_MAX_TOKENS,
  type WindowHeader,
  type WindowMessage,
} from './windows.ts';

const header: WindowHeader = { conversationName: 'general', parentName: null };
const noTargets = new Map<string, ReplyTarget>();
const start = Date.parse('2026-01-01T12:00:00Z');

let nextId = 1;
function message(
  minutes: number,
  text: string,
  overrides: Partial<WindowMessage> = {},
): WindowMessage {
  const id = nextId++;
  return {
    id,
    sourceMessageId: `m${id}`,
    createdAt: new Date(start + minutes * 60_000),
    authorName: 'alice',
    authorIsBot: false,
    content: text,
    text,
    attachments: [],
    replyToSourceMessageId: null,
    ...overrides,
  };
}

/** `count` messages a minute apart, saying `0`, `1`, … */
function run(count: number, fromMinute = 0): WindowMessage[] {
  return Array.from({ length: count }, (_, i) =>
    message(fromMinute + i, String(i)),
  );
}

describe('isWindowLine', () => {
  it('leaves out bots and messages with nothing in them', () => {
    assert.equal(isWindowLine(message(0, 'hi')), true);
    assert.equal(isWindowLine(message(0, 'hi', { authorIsBot: true })), false);
    assert.equal(isWindowLine(message(0, '  \n ')), false);
    assert.equal(
      isWindowLine(
        message(0, '', {
          attachments: [{ filename: 'a.png', contentType: 'image/png' }],
        }),
      ),
      true,
    );
  });
});

describe('splitSessions', () => {
  it('splits at gaps of the session gap or more', () => {
    const messages = [
      message(0, 'a'),
      message(29, 'b'),
      message(29 + SESSION_GAP_MS / 60_000, 'c'),
    ];
    const sessions = splitSessions(messages);
    assert.deepEqual(
      sessions.map((session) => session.map((m) => m.text)),
      [['a', 'b'], ['c']],
    );
  });

  it("doesn't let a bot's message bridge or split sessions", () => {
    const sessions = splitSessions([
      message(0, 'a'),
      message(20, 'beep', { authorIsBot: true }),
      message(40, 'b'),
    ]);
    assert.equal(sessions.length, 2);
  });
});

describe('cutSession', () => {
  it('makes one incomplete window of a short session', () => {
    const windows = cutSession(run(4), header, noTargets);
    assert.equal(windows.length, 1);
    assert.equal(windows[0]?.messageCount, 4);
    assert.equal(windows[0]?.complete, false);
    assert.equal(
      windows[0]?.embedText,
      '#general\nalice: 0\nalice: 1\nalice: 2\nalice: 3',
    );
  });

  it('overlaps windows and marks full ones complete', () => {
    const session = run(15);
    const windows = cutSession(session, header, noTargets);
    assert.deepEqual(
      windows.map((w) => [w.firstMessageId, w.lastMessageId, w.complete]),
      [
        [session[0]?.id, session[9]?.id, true],
        [session[7]?.id, session[14]?.id, false],
      ],
    );
  });

  it("doesn't start a window made only of the last one's overlap", () => {
    const windows = cutSession(run(WINDOW_MAX_MESSAGES), header, noTargets);
    assert.equal(windows.length, 1);
    assert.equal(windows[0]?.complete, true);
  });

  it('keeps earlier windows when a message is added to the end', () => {
    const session = run(20);
    const before = cutSession(session.slice(0, 19), header, noTargets);
    const after = cutSession(session, header, noTargets);
    assert.deepEqual(after.slice(0, -1), before.slice(0, -1));
  });

  it('stops a window at the token limit', () => {
    const long = 'x'.repeat(600);
    const windows = cutSession(
      [message(0, long), message(1, long), message(2, long)],
      header,
      noTargets,
    );
    assert.ok(windows.length > 1);
    assert.equal(windows[0]?.messageCount, 2);
    assert.equal(windows[0]?.complete, true);
  });

  it('cuts a message too long for a window on its own', () => {
    const windows = cutSession(
      [message(0, 'y'.repeat(WINDOW_MAX_TOKENS * 10))],
      header,
      noTargets,
    );
    assert.equal(windows.length, 1);
    assert.equal(windows[0]?.complete, true);
    assert.ok(windows[0]?.embedText.endsWith('…'));
    assert.ok((windows[0]?.embedText.length ?? 0) <= WINDOW_MAX_TOKENS * 3);
  });

  it('quotes a replied-to message from outside the window', () => {
    const question = message(-120, 'did anyone figure out the router', {
      authorName: 'alice',
    });
    const answer = message(0, 'it was dns', {
      authorName: 'charlie',
      replyToSourceMessageId: question.sourceMessageId,
    });
    const targets = new Map([[question.sourceMessageId, question]]);
    const [window] = cutSession([answer], header, targets);
    assert.equal(
      window?.embedText,
      '#general\ncharlie (replying to alice: "did anyone figure out the router"): it was dns',
    );
  });

  it("doesn't quote a replied-to message already in the window", () => {
    const question = message(0, 'router?');
    const answer = message(1, 'dns', {
      authorName: 'bob',
      replyToSourceMessageId: question.sourceMessageId,
    });
    const targets = new Map([[question.sourceMessageId, question]]);
    const [window] = cutSession([question, answer], header, targets);
    assert.equal(window?.embedText, '#general\nalice: router?\nbob: dns');
  });

  it('cuts long quotes', () => {
    const target = message(-60, 'z'.repeat(300), {
      authorName: 'bot',
      authorIsBot: true,
    });
    const reply = message(0, 'ok', {
      replyToSourceMessageId: target.sourceMessageId,
    });
    const [window] = cutSession(
      [reply],
      header,
      new Map([[target.sourceMessageId, target]]),
    );
    const quote = /"(.*)"/.exec(window?.embedText ?? '')?.[1] ?? '';
    assert.equal([...quote].length, 100);
    assert.ok(quote.endsWith('…'));
  });
});

describe('cutConversation', () => {
  it('names the thread and its channel in the header', () => {
    const [window] = cutConversation(
      [message(0, 'hi')],
      { conversationName: 'router help', parentName: 'homelab' },
      noTargets,
    );
    assert.equal(window?.embedText, '#homelab › router help\nalice: hi');
  });

  it('never spans a session gap', () => {
    const windows = cutConversation(
      [...run(3), ...run(3, 3 + SESSION_GAP_MS / 60_000)],
      header,
      noTargets,
    );
    assert.equal(windows.length, 2);
  });
});

describe('renderBody', () => {
  it('names attachments', () => {
    assert.equal(
      renderBody({
        text: 'look',
        attachments: [
          { filename: 'shot.png', contentType: 'image/png' },
          { filename: 'notes.txt', contentType: 'text/plain' },
        ],
      }),
      'look [image] [file: notes.txt]',
    );
  });
});

describe('lastSessionStart', () => {
  it('finds where the last session starts', () => {
    const messages = [
      ...run(3),
      message(10, 'bot', { authorIsBot: true }),
      ...run(2, 3 + SESSION_GAP_MS / 60_000),
    ];
    assert.equal(lastSessionStart(messages), 4);
    assert.equal(lastSessionStart(run(5)), 0);
    assert.equal(lastSessionStart([]), 0);
  });
});
