import { Injectable } from '@nestjs/common';

import {
  AlbumApiError,
  AlbumEvents,
  ItemPresenter,
  ItemsStore,
  MediaSigner,
} from '@libs/photos-library-core';
import type { Thread, ThreadSummary } from '@projects/memories-contracts';

import { type Arrangement, cleanPeople } from './arrange';
import {
  type NewThreadItem,
  type ThreadEdits,
  type ThreadRecord,
  ThreadsStore,
} from './threads.store';

/** What can be said about a thread, as the API takes it. */
type ThreadFields = {
  title?: string | null;
  note?: string;
  people?: string[];
  happenedAt?: number | null;
};

/** A signed-in user's threads (`viewer`), which only they can see. */
@Injectable()
export class ThreadsService {
  constructor(
    private readonly threads: ThreadsStore,
    private readonly items: ItemsStore,
    private readonly presenter: ItemPresenter,
    private readonly signer: MediaSigner,
    private readonly events: AlbumEvents,
  ) {}

  public async list(
    { page, pageSize }: { page: number; pageSize: number },
    viewer: string,
  ) {
    const { threads, total } = await this.threads.page(viewer, {
      page,
      pageSize,
    });
    return {
      threads: await Promise.all(
        threads.map(
          async ({
            covers,
            screenshotCount,
            contextCount,
            ...thread
          }): Promise<ThreadSummary> => {
            const signed = await Promise.all(
              covers.map((cover) => this.signer.media(cover)),
            );
            return {
              ...fieldsOf(thread),
              screenshotCount,
              contextCount,
              covers: signed.flatMap((cover) => cover ?? []),
            };
          },
        ),
      ),
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      total,
    };
  }

  public async get(threadId: string, viewer: string): Promise<Thread> {
    const found = await this.threads.get(threadId, viewer);
    if (!found) throw notFound(threadId);
    const { thread, placements } = found;
    const listed = await this.items.listedOf(
      viewer,
      placements.map(({ itemId }) => itemId),
    );
    const inRole = (role: NewThreadItem['role']) =>
      Promise.all(
        placements.flatMap((place) => {
          const item = place.role === role && listed.get(place.itemId);
          return item ? [this.presenter.media(item, null, viewer)] : [];
        }),
      );
    const [screenshots, context] = await Promise.all([
      inRole('screenshot'),
      inRole('context'),
    ]);
    return { ...fieldsOf(thread), screenshots, context };
  }

  public async create(
    { items, ...fields }: ThreadFields & { items: NewThreadItem[] },
    viewer: string,
  ): Promise<Thread> {
    const threadId = await this.threads.create(viewer, editsOf(fields), items);
    if (threadId === null) throw notUploader();
    this.changed(viewer);
    return await this.get(threadId, viewer);
  }

  public async update(
    threadId: string,
    fields: ThreadFields,
    viewer: string,
  ): Promise<Thread> {
    if (!(await this.threads.update(threadId, viewer, editsOf(fields)))) {
      throw notFound(threadId);
    }
    this.changed(viewer);
    return await this.get(threadId, viewer);
  }

  public async delete(threadId: string, viewer: string): Promise<void> {
    if (!(await this.threads.delete(threadId, viewer))) {
      throw notFound(threadId);
    }
    this.changed(viewer);
  }

  public async addItems(
    threadId: string,
    items: NewThreadItem[],
    viewer: string,
  ): Promise<{ added: number }> {
    const added = await this.threads.addItems(threadId, viewer, items);
    if (added === 'not_found') throw notFound(threadId);
    if (added === 'not_uploader') throw notUploader();
    if (added > 0) this.changed(viewer);
    return { added };
  }

  public async removeItems(
    threadId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ removed: number }> {
    const removed = await this.threads.removeItems(threadId, viewer, itemIds);
    if (removed === null) throw notFound(threadId);
    if (removed > 0) this.changed(viewer);
    return { removed };
  }

  public async arrangeItems(
    threadId: string,
    wanted: Arrangement,
    viewer: string,
  ): Promise<Thread> {
    if (!(await this.threads.arrangeItems(threadId, viewer, wanted))) {
      throw notFound(threadId);
    }
    this.changed(viewer);
    return await this.get(threadId, viewer);
  }

  /** The threads an item is in, for its page in the viewer's library. */
  public ofItem(itemId: string, viewer: string) {
    return this.threads.ofItem(itemId, viewer);
  }

  /** See `MEMORIES_LIVE_TOPICS`. */
  private changed(viewer: string): void {
    this.events.uploadsChanged(viewer);
  }
}

function fieldsOf(thread: ThreadRecord) {
  return {
    id: thread.id,
    title: thread.title,
    note: thread.note,
    people: thread.people,
    happenedAt: thread.happenedAt?.getTime() ?? null,
    date: thread.date.getTime(),
    createdAt: thread.createdAt.getTime(),
    updatedAt: thread.updatedAt.getTime(),
  };
}

/** Only the fields given: the rest stay as they are. */
function editsOf({
  title,
  note,
  people,
  happenedAt,
}: ThreadFields): ThreadEdits {
  return {
    ...(title === undefined ? {} : { title: title?.trim() || null }),
    ...(note === undefined ? {} : { note: note.trim() }),
    ...(people === undefined ? {} : { people: cleanPeople(people) }),
    ...(happenedAt === undefined
      ? {}
      : { happenedAt: happenedAt === null ? null : new Date(happenedAt) }),
  };
}

function notFound(threadId: string): AlbumApiError {
  return new AlbumApiError(404, 'not_found', `No thread ${threadId}`);
}

function notUploader(): AlbumApiError {
  return new AlbumApiError(
    403,
    'not_uploader',
    'A thread only takes items you uploaded',
  );
}
