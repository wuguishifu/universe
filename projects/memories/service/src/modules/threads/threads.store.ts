import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { isUuid, type Tx } from '@libs/photos-library-core';
import {
  THREAD_COVERS,
  type ThreadItemRole,
} from '@projects/memories-contracts';
import {
  derivatives,
  items,
  type MemoriesThreadItemRole,
  threadItems,
  threads,
} from '@projects/memories-db-schema';

import { arrange, type Arrangement, type Placement } from './arrange';

/** A thread, with the date it's sorted by. */
export type ThreadRecord = typeof threads.$inferSelect & { date: Date };

export type ThreadListRecord = ThreadRecord & {
  screenshotCount: number;
  contextCount: number;
  covers: (typeof derivatives.$inferSelect)[];
};

export type ThreadEdits = Partial<
  Pick<typeof threads.$inferInsert, 'title' | 'note' | 'people' | 'happenedAt'>
>;

export type NewThreadItem = { itemId: string; role: ThreadItemRole };

/**
 * Threads and what's in them, always as their owner (`owner`): a thread of anyone else's doesn't
 * exist. Like the library's stores, anything that changes what's in a thread locks the items first, in
 * order by ID, then the thread, so changes take turns and can't deadlock with items being deleted.
 */
@Injectable()
export class ThreadsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** A page of the owner's threads, newest first by date, and how many they have in all. */
  public async page(
    owner: string,
    { page, pageSize }: { page: number; pageSize: number },
  ): Promise<{ threads: ThreadListRecord[]; total: number }> {
    const stats = this.stats();
    const date = dateOf(stats);
    const [rows, [counted]] = await Promise.all([
      this.db
        .select({
          thread: threads,
          date,
          screenshotCount:
            sql<number>`coalesce(${stats.screenshots}, 0)`.mapWith(Number),
          contextCount: sql<number>`coalesce(${stats.context}, 0)`.mapWith(
            Number,
          ),
        })
        .from(threads)
        .leftJoin(stats, eq(stats.threadId, threads.id))
        .where(eq(threads.ownerId, owner))
        .orderBy(desc(date), desc(threads.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db
        .select({ total: count() })
        .from(threads)
        .where(eq(threads.ownerId, owner)),
    ]);
    const covers = await this.covers(rows.map((row) => row.thread.id));
    return {
      threads: rows.map(({ thread, ...row }) => ({
        ...thread,
        ...row,
        covers: covers.get(thread.id) ?? [],
      })),
      total: counted?.total ?? 0,
    };
  }

  /** A thread and where its items go, listed or not, each role's in order. */
  public async get(
    threadId: string,
    owner: string,
  ): Promise<{ thread: ThreadRecord; placements: Placement[] } | null> {
    if (!isUuid(threadId)) return null;
    const stats = this.stats();
    const [row] = await this.db
      .select({ thread: threads, date: dateOf(stats) })
      .from(threads)
      .leftJoin(stats, eq(stats.threadId, threads.id))
      .where(and(eq(threads.id, threadId), eq(threads.ownerId, owner)));
    if (!row) return null;
    return {
      thread: { ...row.thread, date: row.date },
      placements: await this.placements(this.db, threadId),
    };
  }

  /** The owner's threads that have the item, by when it was added. */
  public async ofItem(
    itemId: string,
    owner: string,
  ): Promise<{ id: string; title: string | null }[]> {
    if (!isUuid(itemId)) return [];
    return await this.db
      .select({ id: threads.id, title: threads.title })
      .from(threads)
      .innerJoin(threadItems, eq(threadItems.threadId, threads.id))
      .where(and(eq(threadItems.itemId, itemId), eq(threads.ownerId, owner)))
      .orderBy(asc(threadItems.addedAt), asc(threads.id));
  }

  /** Makes a thread. Null, with nothing made, if `owner` didn't upload all of its items. */
  public async create(
    owner: string,
    values: ThreadEdits,
    added: readonly NewThreadItem[],
  ): Promise<string | null> {
    return await this.db.transaction(async (tx) => {
      const own = await this.lockOwn(tx, owner, added);
      if (!own) return null;
      const [created] = await tx
        .insert(threads)
        .values({ ...values, ownerId: owner })
        .returning({ id: threads.id });
      if (!created) throw new Error("The thread wasn't saved");
      await this.append(tx, created.id, own);
      return created.id;
    });
  }

  /** Whether there was such a thread. */
  public async update(
    threadId: string,
    owner: string,
    edits: ThreadEdits,
  ): Promise<boolean> {
    if (!isUuid(threadId)) return false;
    const updated = await this.db
      .update(threads)
      .set({ ...edits, updatedAt: new Date() })
      .where(and(eq(threads.id, threadId), eq(threads.ownerId, owner)))
      .returning({ id: threads.id });
    return updated.length > 0;
  }

  /** Deletes a thread, and none of its items. Whether there was one. */
  public async delete(threadId: string, owner: string): Promise<boolean> {
    return await this.change(threadId, owner, async (tx) => {
      await tx.delete(threads).where(eq(threads.id, threadId));
    }).then((result) => result !== null);
  }

  /**
   * Adds items to the end of a thread; ones it has already stay where they are. Returns how many it
   * added, or why none were.
   */
  public async addItems(
    threadId: string,
    owner: string,
    added: readonly NewThreadItem[],
  ): Promise<number | 'not_found' | 'not_uploader'> {
    if (!isUuid(threadId)) return 'not_found';
    return await this.db.transaction(async (tx) => {
      const own = await this.lockOwn(tx, owner, added);
      if (!(await this.lockThread(tx, threadId, owner))) return 'not_found';
      if (!own) return 'not_uploader';
      const count = await this.append(tx, threadId, own);
      if (count > 0) await this.touch(tx, threadId);
      return count;
    });
  }

  /** Takes items out of a thread. How many there were, or null without such a thread. */
  public async removeItems(
    threadId: string,
    owner: string,
    itemIds: readonly string[],
  ): Promise<number | null> {
    const ids = itemIds.filter(isUuid);
    return await this.change(threadId, owner, async (tx) => {
      const removed = await tx
        .delete(threadItems)
        .where(
          and(
            eq(threadItems.threadId, threadId),
            inArray(threadItems.itemId, ids),
          ),
        )
        .returning({ itemId: threadItems.itemId });
      if (removed.length > 0) await this.touch(tx, threadId);
      return removed.length;
    });
  }

  /** Puts a thread's items in an order (see `arrange`). Whether there was such a thread. */
  public async arrangeItems(
    threadId: string,
    owner: string,
    wanted: Arrangement,
  ): Promise<boolean> {
    const arranged = await this.change(threadId, owner, async (tx) => {
      const places = arrange(await this.placements(tx, threadId), wanted);
      if (places.length > 0) {
        const values = sql.join(
          places.map(
            ({ itemId, role, position }) =>
              sql`(${itemId}::uuid, ${role}::memories.thread_item_role, ${position}::int)`,
          ),
          sql`, `,
        );
        await tx.execute(sql`
          update ${threadItems} set role = p.role, position = p.position
          from (values ${values}) as p (item_id, role, position)
          where ${threadItems.threadId} = ${threadId} and ${threadItems.itemId} = p.item_id`);
      }
      await this.touch(tx, threadId);
      return true;
    });
    return arranged ?? false;
  }

  /** Runs `work` with a thread and its items locked. Null, without running it, if there's none. */
  private async change<T>(
    threadId: string,
    owner: string,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T | null> {
    if (!isUuid(threadId)) return null;
    return await this.db.transaction(async (tx) => {
      await tx
        .select({ id: items.id })
        .from(items)
        .where(
          inArray(
            items.id,
            tx
              .select({ itemId: threadItems.itemId })
              .from(threadItems)
              .where(eq(threadItems.threadId, threadId)),
          ),
        )
        .orderBy(asc(items.id))
        .for('key share');
      if (!(await this.lockThread(tx, threadId, owner))) return null;
      return await work(tx);
    });
  }

  private async lockThread(
    tx: Tx,
    threadId: string,
    owner: string,
  ): Promise<boolean> {
    const [locked] = await tx
      .select({ id: threads.id })
      .from(threads)
      .where(and(eq(threads.id, threadId), eq(threads.ownerId, owner)))
      .for('update');
    return locked !== undefined;
  }

  /**
   * These items, each once and locked so it isn't deleted before it's added, without any that don't
   * exist. Null if `owner` didn't upload them all.
   */
  private async lockOwn(
    tx: Tx,
    owner: string,
    added: readonly NewThreadItem[],
  ): Promise<NewThreadItem[] | null> {
    const roles = new Map<string, ThreadItemRole>();
    for (const { itemId, role } of added) {
      if (isUuid(itemId) && !roles.has(itemId.toLowerCase())) {
        roles.set(itemId.toLowerCase(), role);
      }
    }
    if (roles.size === 0) return [];
    const rows = await tx
      .select({ id: items.id, uploadedBy: items.uploadedBy })
      .from(items)
      .where(inArray(items.id, [...roles.keys()]))
      .orderBy(asc(items.id))
      .for('key share');
    if (rows.some((row) => row.uploadedBy !== owner)) return null;
    const found = new Set(rows.map((row) => row.id));
    return [...roles]
      .filter(([itemId]) => found.has(itemId))
      .map(([itemId, role]) => ({ itemId, role }));
  }

  /** Adds items after the ones the thread has. How many it didn't have. Lock the thread first. */
  private async append(
    tx: Tx,
    threadId: string,
    added: readonly NewThreadItem[],
  ): Promise<number> {
    if (added.length === 0) return 0;
    const current = await this.placements(tx, threadId);
    const next = { screenshot: 0, context: 0 };
    for (const { role, position } of current) {
      next[role] = Math.max(next[role], position + 1);
    }
    const rows = await tx
      .insert(threadItems)
      .values(
        added.map(({ itemId, role }) => ({
          threadId,
          itemId,
          role,
          position: next[role]++,
        })),
      )
      .onConflictDoNothing()
      .returning({ itemId: threadItems.itemId });
    return rows.length;
  }

  private async touch(tx: Tx, threadId: string): Promise<void> {
    await tx
      .update(threads)
      .set({ updatedAt: new Date() })
      .where(eq(threads.id, threadId));
  }

  private async placements(
    db: UniverseDb | Tx,
    threadId: string,
  ): Promise<Placement[]> {
    return await db
      .select({
        itemId: threadItems.itemId,
        role: threadItems.role,
        position: threadItems.position,
      })
      .from(threadItems)
      .where(eq(threadItems.threadId, threadId))
      .orderBy(
        asc(threadItems.role),
        asc(threadItems.position),
        asc(threadItems.itemId),
      );
  }

  /** What's counted from each thread's listed items. */
  private stats() {
    const isScreenshot = sql`${threadItems.role} = 'screenshot'`;
    return this.db
      .select({
        threadId: threadItems.threadId,
        screenshots: sql<number>`count(*) filter (where ${isScreenshot})`.as(
          'screenshots',
        ),
        context: sql<number>`count(*) filter (where not ${isScreenshot})`.as(
          'context',
        ),
        takenAt: sql<Date | null>`coalesce(
          min(${items.takenAt}) filter (where ${isScreenshot}), min(${items.takenAt})
        )`.as('first_taken_at'),
      })
      .from(threadItems)
      .innerJoin(items, eq(items.id, threadItems.itemId))
      .where(eq(items.status, 'ready'))
      .groupBy(threadItems.threadId)
      .as('stats');
  }

  /** Each thread's first few thumbnails, screenshots first. */
  private async covers(
    threadIds: string[],
  ): Promise<Map<string, (typeof derivatives.$inferSelect)[]>> {
    const covers = new Map<string, (typeof derivatives.$inferSelect)[]>();
    if (threadIds.length === 0) return covers;
    const ranked = this.db
      .select({
        threadId: threadItems.threadId,
        itemId: threadItems.itemId,
        place: sql<number>`row_number() over (
          partition by ${threadItems.threadId}
          order by ${threadItems.role}, ${threadItems.position}, ${threadItems.itemId}
        )`.as('place'),
      })
      .from(threadItems)
      .innerJoin(items, eq(items.id, threadItems.itemId))
      .where(
        and(
          inArray(threadItems.threadId, threadIds),
          eq(items.status, 'ready'),
        ),
      )
      .as('ranked');
    const rows = await this.db
      .select({ threadId: ranked.threadId, thumb: derivatives })
      .from(ranked)
      .innerJoin(
        derivatives,
        and(
          eq(derivatives.itemId, ranked.itemId),
          eq(derivatives.kind, 'thumb'),
        ),
      )
      .where(sql`${ranked.place} <= ${THREAD_COVERS}`)
      .orderBy(asc(ranked.place));
    for (const { threadId, thumb } of rows) {
      covers.set(threadId, [...(covers.get(threadId) ?? []), thumb]);
    }
    return covers;
  }
}

/** What a thread is sorted by (see the contracts' `date`). */
function dateOf(stats: ReturnType<ThreadsStore['stats']>) {
  return sql<Date>`coalesce(${threads.happenedAt}, ${stats.takenAt}, ${threads.createdAt})`.mapWith(
    threads.createdAt,
  );
}

// The roles are written out in the db-schema and the contracts. This fails to compile when they
// drift (in either direction).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const assertSame = <T extends true>(): T | undefined => undefined;
assertSame<Same<MemoriesThreadItemRole, ThreadItemRole>>();
