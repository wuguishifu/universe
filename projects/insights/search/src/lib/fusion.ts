// Pure, with no imports, so `node --test` can load it on Node's type stripping.

/**
 * Reciprocal rank fusion's constant: a result's score from one list is 1 / (RRF_K + rank). The
 * usual 60 keeps the top few ranks from swamping agreement between the lists.
 */
export const RRF_K = 60;

/** Where a message is in its conversation: messages sort by time, then ID. */
export type Position = { createdAt: Date; id: number };

/** A message the message query matched, ranked from 1. */
export type MessageMatch = {
  messageId: number;
  conversationId: string;
  position: Position;
  distance: number;
  rank: number;
};

/** A window the window query matched, in the order its query ranked them. */
export type WindowMatch = {
  conversationId: string;
  first: Position;
  last: Position;
  distance: number;
};

/** One or more overlapping windows of one conversation, ranked from 1 by their closest window. */
export type Span = {
  conversationId: string;
  first: Position;
  last: Position;
  distance: number;
  rank: number;
};

export type FusedResult =
  | {
      kind: 'span';
      span: Span;
      /** The best message match inside the span, when the message query also found one. */
      message: MessageMatch | undefined;
      score: number;
    }
  | { kind: 'message'; message: MessageMatch; score: number };

export function comparePositions(a: Position, b: Position): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id;
}

/**
 * Merges windows that share messages (consecutive windows overlap) into spans, so one exchange
 * shows once. Spans are ranked by their closest window.
 */
export function mergeSpans(matches: readonly WindowMatch[]): Span[] {
  const byConversation = new Map<string, WindowMatch[]>();
  for (const match of matches) {
    const group = byConversation.get(match.conversationId) ?? [];
    group.push(match);
    byConversation.set(match.conversationId, group);
  }

  const spans: Omit<Span, 'rank'>[] = [];
  for (const group of byConversation.values()) {
    const sorted = [...group].sort((a, b) =>
      comparePositions(a.first, b.first),
    );
    let current: Omit<Span, 'rank'> | undefined;
    for (const match of sorted) {
      if (current && comparePositions(match.first, current.last) <= 0) {
        if (comparePositions(match.last, current.last) > 0) {
          current.last = match.last;
        }
        current.distance = Math.min(current.distance, match.distance);
        continue;
      }
      current = { ...match };
      spans.push(current);
    }
  }
  return spans
    .sort((a, b) => a.distance - b.distance)
    .map((span, index) => ({ ...span, rank: index + 1 }));
}

export function spanContains(span: Span, message: MessageMatch): boolean {
  return (
    span.conversationId === message.conversationId &&
    comparePositions(message.position, span.first) >= 0 &&
    comparePositions(message.position, span.last) <= 0
  );
}

/**
 * Message and span matches as one list, best first, by reciprocal rank fusion: rank, not
 * similarity, because window and message similarities aren't on the same scale. A message inside a
 * span joins it rather than showing twice, adding its rank's score to the span's. With either list
 * empty this is just the other list in its order.
 */
export function fuse(
  messages: readonly MessageMatch[],
  spans: readonly Span[],
  limit: number,
): FusedResult[] {
  const joined = new Map<Span, MessageMatch>();
  const alone: MessageMatch[] = [];
  for (const message of [...messages].sort((a, b) => a.rank - b.rank)) {
    const span = spans.find((each) => spanContains(each, message));
    if (!span) alone.push(message);
    // The span keeps its best-ranked message; the others are already in it.
    else if (!joined.has(span)) joined.set(span, message);
  }

  const results: (FusedResult & { distance: number })[] = [
    ...spans.map((span) => {
      const message = joined.get(span);
      return {
        kind: 'span' as const,
        span,
        message,
        score: rrf(span.rank) + (message ? rrf(message.rank) : 0),
        distance: Math.min(span.distance, message?.distance ?? Infinity),
      };
    }),
    ...alone.map((message) => ({
      kind: 'message' as const,
      message,
      score: rrf(message.rank),
      distance: message.distance,
    })),
  ];
  return results
    .sort((a, b) => b.score - a.score || a.distance - b.distance)
    .slice(0, limit)
    .map(({ distance: _, ...result }) => result);
}

/**
 * At most `max` of `items`, keeping the one at `index` and as many on each side of it as fit,
 * shifted to stay within the list: the messages a long window result shows around its hit.
 */
export function sliceAround<T>(
  items: readonly T[],
  index: number,
  max: number,
): T[] {
  if (items.length <= max) return [...items];
  const start = Math.min(
    Math.max(0, index - Math.floor((max - 1) / 2)),
    items.length - max,
  );
  return items.slice(start, start + max);
}

function rrf(rank: number): number {
  return 1 / (RRF_K + rank);
}
