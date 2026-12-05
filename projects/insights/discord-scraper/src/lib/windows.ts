// Pure, with only type imports, so `node --test` can load it on Node's type stripping.
import type { InsightsAttachment } from '@projects/insights-db-schema';

/**
 * Bump whenever anything below changes the windows it cuts or the text it renders: on its next
 * start the bot redoes every conversation with older windows, and the sweep re-embeds the windows
 * whose text changed.
 */
export const WINDOWER_VERSION = 1;

/** A gap at least this long between two messages starts a new session; windows never span one. */
export const SESSION_GAP_MS = 30 * 60_000;
/** Most messages in a window. A session with no more than this is one window. */
export const WINDOW_MAX_MESSAGES = 10;
/** Most (estimated) tokens in a window's text, header included. */
export const WINDOW_MAX_TOKENS = 512;
/** How many messages each window shares with the one before it. */
export const WINDOW_OVERLAP = 3;
/** Longest quote of a replied-to message from outside the window. */
export const REPLY_QUOTE_MAX_CHARACTERS = 100;

/**
 * Rough characters per token for chat text, on the low side so windows stay under the limit. The
 * embeddings worker's `truncated` flag catches any that don't.
 */
const CHARACTERS_PER_TOKEN = 3;

/** A stored message, as the windower needs it. */
export type WindowMessage = {
  id: number;
  sourceMessageId: string;
  createdAt: Date;
  authorName: string;
  authorIsBot: boolean;
  /** As stored, with its markup: only used to tell whether the message says anything. */
  content: string;
  /** For people to read: mentions as names (readableTexts). */
  text: string;
  attachments: readonly Pick<InsightsAttachment, 'filename' | 'contentType'>[];
  replyToSourceMessageId: string | null;
};

/** A replied-to message, quoted when it isn't in the window. */
export type ReplyTarget = Pick<
  WindowMessage,
  'authorName' | 'text' | 'attachments'
>;

/** Where the window's messages were sent, for its header. */
export type WindowHeader = {
  /** The channel, or the thread for a message in one. */
  conversationName: string;
  /** A thread's channel or forum. */
  parentName: string | null;
};

export type WindowDraft = {
  firstMessageId: number;
  lastMessageId: number;
  firstCreatedAt: Date;
  lastCreatedAt: Date;
  messageCount: number;
  /** Hit WINDOW_MAX_MESSAGES or WINDOW_MAX_TOKENS, so a later message can't change it. */
  complete: boolean;
  embedText: string;
};

/**
 * Whether a message gets a line in windows (and so counts towards sessions): not a bot's or a
 * webhook's, and with some text or an attachment. The windower's SQL that finds where a session
 * starts applies the same test (`content ~ '\S'`), so both agree on where sessions break.
 */
export function isWindowLine(
  message: Pick<WindowMessage, 'authorIsBot' | 'content' | 'attachments'>,
): boolean {
  return (
    !message.authorIsBot &&
    (/\S/.test(message.content) || message.attachments.length > 0)
  );
}

/**
 * The messages that get lines, in sessions: runs with no gap of SESSION_GAP_MS or more. `messages`
 * must be in the order they were sent.
 */
export function splitSessions(
  messages: readonly WindowMessage[],
): WindowMessage[][] {
  const sessions: WindowMessage[][] = [];
  let current: WindowMessage[] = [];
  let previous: WindowMessage | undefined;
  for (const message of messages) {
    if (!isWindowLine(message)) continue;
    if (
      previous &&
      message.createdAt.getTime() - previous.createdAt.getTime() >=
        SESSION_GAP_MS
    ) {
      sessions.push(current);
      current = [];
    }
    current.push(message);
    previous = message;
  }
  if (current.length > 0) sessions.push(current);
  return sessions;
}

/**
 * The index in `messages` where its last session starts: 0 if it's all one session. Messages that
 * don't get lines are skipped, as in `splitSessions`. Lets the windower cut a long history a page at
 * a time while holding back the session that may continue on the next page.
 */
export function lastSessionStart(messages: readonly WindowMessage[]): number {
  let start = 0;
  let previous: WindowMessage | undefined;
  messages.forEach((message, index) => {
    if (!isWindowLine(message)) return;
    if (
      previous &&
      message.createdAt.getTime() - previous.createdAt.getTime() >=
        SESSION_GAP_MS
    ) {
      start = index;
    }
    previous = message;
  });
  return start;
}

/**
 * Every window of a stretch of one conversation that starts at a session's first message.
 * `messages` must be in the order they were sent; `replyTargets` holds the messages they reply to,
 * by source message ID, wherever they are.
 */
export function cutConversation(
  messages: readonly WindowMessage[],
  header: WindowHeader,
  replyTargets: ReadonlyMap<string, ReplyTarget>,
): WindowDraft[] {
  return splitSessions(messages).flatMap((session) =>
    cutSession(session, header, replyTargets),
  );
}

/**
 * Windows of one session: from its first message, each as many messages as fit, then the next
 * starting WINDOW_OVERLAP messages before the last one ended. Starts only depend on the messages
 * before them, so a message added to the end changes the last window and nothing else.
 */
export function cutSession(
  session: readonly WindowMessage[],
  header: WindowHeader,
  replyTargets: ReadonlyMap<string, ReplyTarget>,
): WindowDraft[] {
  const headerLine = renderHeader(header);
  const headerTokens = estimateTokens(headerLine) + 1;
  const windows: WindowDraft[] = [];

  let start = 0;
  while (start < session.length) {
    const lines: string[] = [];
    const inWindow = new Set<string>();
    let tokens = headerTokens;
    let cutShort = false;
    let end = start;

    while (end < session.length && lines.length < WINDOW_MAX_MESSAGES) {
      const message = session[end];
      if (!message) break;
      let line = renderLine(message, inWindow, replyTargets);
      let lineTokens = estimateTokens(line) + 1;
      if (tokens + lineTokens > WINDOW_MAX_TOKENS) {
        if (lines.length > 0) break;
        // A message too long for a window on its own gets one anyway, cut to fit.
        line = cutText(
          line,
          (WINDOW_MAX_TOKENS - headerTokens - 1) * CHARACTERS_PER_TOKEN,
        );
        lineTokens = estimateTokens(line) + 1;
        cutShort = true;
      }
      lines.push(line);
      inWindow.add(message.sourceMessageId);
      tokens += lineTokens;
      end++;
    }

    const first = session[start];
    const last = session[end - 1];
    if (!first || !last) break;
    windows.push({
      firstMessageId: first.id,
      lastMessageId: last.id,
      firstCreatedAt: first.createdAt,
      lastCreatedAt: last.createdAt,
      messageCount: lines.length,
      // Stopped before the session's end, so it was full.
      complete:
        end < session.length ||
        lines.length === WINDOW_MAX_MESSAGES ||
        cutShort,
      embedText: [headerLine, ...lines].join('\n'),
    });

    if (end >= session.length) break;
    start = Math.max(start + 1, end - WINDOW_OVERLAP);
  }
  return windows;
}

/** `#general`, or `#general › thread name` for a thread. */
export function renderHeader({
  conversationName,
  parentName,
}: WindowHeader): string {
  return parentName
    ? `#${parentName} › ${conversationName}`
    : `#${conversationName}`;
}

/** What a message says: its text, then its attachments as `[image]` or `[file: name]`. */
export function renderBody(
  message: Pick<WindowMessage, 'text' | 'attachments'>,
): string {
  const attachments = message.attachments.map((attachment) =>
    attachment.contentType?.startsWith('image/')
      ? '[image]'
      : `[file: ${attachment.filename}]`,
  );
  return [message.text.trim(), ...attachments]
    .filter((part) => part !== '')
    .join(' ');
}

/**
 * `alice: text`, or `bob (replying to alice: "quote"): text` when it replies to a message that
 * isn't earlier in the same window: the quote links a follow-up to a question asked long before.
 */
function renderLine(
  message: WindowMessage,
  inWindow: ReadonlySet<string>,
  replyTargets: ReadonlyMap<string, ReplyTarget>,
): string {
  const body = renderBody(message);
  const replyTo = message.replyToSourceMessageId;
  const target =
    replyTo && !inWindow.has(replyTo) ? replyTargets.get(replyTo) : undefined;
  if (!target) return `${message.authorName}: ${body}`;
  const quote = cutText(
    renderBody(target).replace(/\s+/g, ' '),
    REPLY_QUOTE_MAX_CHARACTERS,
  );
  return `${message.authorName} (replying to ${target.authorName}: "${quote}"): ${body}`;
}

function estimateTokens(text: string): number {
  return Math.ceil([...text].length / CHARACTERS_PER_TOKEN);
}

/** `text`, cut to `maxCharacters` with an ellipsis if it's longer. */
export function cutText(text: string, maxCharacters: number): string {
  const characters = [...text];
  if (characters.length <= maxCharacters) return text;
  return `${characters
    .slice(0, Math.max(0, maxCharacters - 1))
    .join('')
    .trimEnd()}…`;
}

/**
 * A windows_dirty_from that has a whole conversation redone: Discord's epoch, before any message.
 */
export const WINDOWS_FROM_START = new Date('2015-01-01T00:00:00Z');
