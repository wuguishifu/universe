import { formatCount } from '@libs/photos-library-client';
import {
  type AlbumItemSummary,
  MAX_THREAD_ITEMS,
  type Thread,
  type ThreadItemRole,
  type ThreadSummary,
} from '@projects/memories-contracts';

/** What to call a thread: its title, or else who's in it. */
export function threadTitle({
  title,
  people,
}: Pick<Thread, 'title' | 'people'>): string {
  return title ?? (people.length > 0 ? people.join(', ') : 'Untitled thread');
}

/** "4 screenshots · 2 for context". */
export function describeThreadCounts({
  screenshotCount,
  contextCount,
}: Pick<ThreadSummary, 'screenshotCount' | 'contextCount'>): string {
  if (screenshotCount + contextCount === 0) return 'Nothing here yet';
  return [
    screenshotCount > 0 && formatCount(screenshotCount, 'screenshot'),
    contextCount > 0 && `${contextCount.toLocaleString()} for context`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Names typed with commas between them. */
export function parsePeople(text: string): string[] {
  return text
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

export type ThreadPlan<T> = {
  /** The selected items that can go in a thread, by when they were taken. None: there's only why. */
  items: T[];
  title: string;
  body: string;
};

type Selected = Pick<AlbumItemSummary, 'id' | 'canDelete' | 'takenAt'>;

/** What putting the selected items in a thread would do. It only takes what its owner uploaded. */
export function describeThreadItems<T extends Selected>(
  selected: readonly T[],
): ThreadPlan<T> {
  const items = selected
    .filter((item) => item.canDelete)
    .sort((a, b) => a.takenAt - b.takenAt || (a.id < b.id ? -1 : 1));
  const kept = selected.length - items.length;
  if (items.length === 0) {
    return {
      items,
      title:
        kept === 1
          ? "You can't put this in a thread"
          : "You can't put these in a thread",
      body: 'A thread only takes what you uploaded.',
    };
  }
  if (items.length > MAX_THREAD_ITEMS) {
    return {
      items: [],
      title: "That's too many at once",
      body: `Select up to ${MAX_THREAD_ITEMS.toLocaleString()} for a thread.`,
    };
  }
  const one = items.length === 1;
  const stays = `Only you can see your threads. ${one ? 'This stays' : 'These stay'} in any albums ${one ? "it's" : "they're"} in.`;
  return {
    items,
    title: `Add ${formatCount(items.length, 'item')} to a thread`,
    body:
      kept === 0
        ? stays
        : `${stays} The other ${kept === 1 ? 'one was' : `${kept} were`} uploaded by someone else, so ${kept === 1 ? "it's" : "they're"} left out.`,
  };
}

/** What to say about items the thread had already, or null when they were all added. */
export function describeInThread(added: number, total: number): string | null {
  const there = total - added;
  if (there <= 0) return null;
  if (added === 0) {
    return `${total === 1 ? 'It was' : 'They were'} there already, so nothing changed. To switch between screenshot and context, use Arrange on the thread's page.`;
  }
  return `${there === 1 ? 'One was' : `${there.toLocaleString()} were`} there already, and ${there === 1 ? 'stays as it was' : 'stay as they were'}.`;
}

/** A phone's screen is at least this much taller than it's wide; its camera's photos aren't. */
const SCREEN_SHAPE = 1.9;

/**
 * Which items look like screenshots of a chat, to start from: what moves or came off a camera is
 * context. If nothing looks like one, every still photo is taken to be.
 */
export function guessThreadRoles(
  items: readonly Pick<
    AlbumItemSummary,
    'id' | 'kind' | 'isLivePhoto' | 'name' | 'width' | 'height'
  >[],
): Map<string, ThreadItemRole> {
  const stills = items.filter(
    (item) => item.kind === 'photo' && !item.isLivePhoto,
  );
  const likely = stills.filter(
    ({ name, width, height }) =>
      /\.png$/i.test(name) ||
      /screen[\s_-]?shot/i.test(name) ||
      (width !== null && height !== null && height >= width * SCREEN_SHAPE),
  );
  const screenshots = new Set(
    (likely.length > 0 ? likely : stills).map((item) => item.id),
  );
  return new Map(
    items.map((item) => [
      item.id,
      screenshots.has(item.id) ? 'screenshot' : 'context',
    ]),
  );
}

/** A thread's item IDs in order, as its arrange route takes them. */
export type ThreadArrangement = { screenshots: string[]; context: string[] };

/** Moves an item up (-1) or down (1) among those with its role. At the end it stays put. */
export function moveThreadItem(
  arrangement: ThreadArrangement,
  itemId: string,
  by: -1 | 1,
): ThreadArrangement {
  const move = (ids: string[]) => {
    const from = ids.indexOf(itemId);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return ids;
    const moved = ids.filter((id) => id !== itemId);
    moved.splice(to, 0, itemId);
    return moved;
  };
  return {
    screenshots: move(arrangement.screenshots),
    context: move(arrangement.context),
  };
}

/** Puts an item at the end of the other role's. */
export function switchThreadRole(
  arrangement: ThreadArrangement,
  itemId: string,
): ThreadArrangement {
  const { screenshots, context } = dropThreadItem(arrangement, itemId);
  if (arrangement.screenshots.includes(itemId)) {
    return { screenshots, context: [...context, itemId] };
  }
  if (arrangement.context.includes(itemId)) {
    return { screenshots: [...screenshots, itemId], context };
  }
  return arrangement;
}

export function dropThreadItem(
  { screenshots, context }: ThreadArrangement,
  itemId: string,
): ThreadArrangement {
  return {
    screenshots: screenshots.filter((id) => id !== itemId),
    context: context.filter((id) => id !== itemId),
  };
}
