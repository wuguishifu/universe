import { eq, sql } from 'drizzle-orm';

import { items, threadItems } from '@projects/memories-db-schema';

/** Items in a thread, which the library doesn't count as `unfiled`. */
export const inAThread = () =>
  sql`exists (select 1 from ${threadItems} where ${eq(threadItems.itemId, items.id)})`;
