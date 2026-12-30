import { z } from 'zod';

import { albumItemsQuerySchema } from './album';

/**
 * How a grid too long to load is read: how many squares each month has says how tall it is and where
 * each month goes, and only the months on screen are asked for. Months are the viewer's, so each of
 * these takes their time zone.
 */

/** A month as `YYYY-MM`. */
export const monthSchema = z.string().regex(/^[12]\d{3}-(0[1-9]|1[0-2])$/);

/** An IANA time zone, such as `America/New_York`: what a browser says its own is. */
export const timeZoneSchema = z
  .string()
  .refine(isTimeZone, { message: 'Not a time zone' });

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const monthsQuerySchema = z.object({ timeZone: timeZoneSchema });

export const listMonthsSchema = z.object({
  /** Newest first, as the list is. A month with nothing in it is left out. */
  months: z.array(
    z.object({
      month: monthSchema,
      /** How many squares it has. */
      count: z.number().int(),
    }),
  ),
});
export type ListMonths = z.infer<typeof listMonthsSchema>;

/**
 * A page of a list, or with `month`, of that month of it: `page`, `pageCount` and `total` are then
 * the month's.
 */
export const monthItemsQuerySchema = albumItemsQuerySchema
  .extend({
    month: monthSchema.optional(),
    /** Whose month it is: `month` needs it. */
    timeZone: timeZoneSchema.optional(),
  })
  .refine(({ month, timeZone }) => month === undefined || timeZone, {
    path: ['timeZone'],
    message: 'A month needs a time zone',
  });

/** Which of a list's items to select: those from one to another, both included, or a month's. */
export const itemIdsQuerySchema = z.union([
  /** In either order. */
  z.object({ from: z.string().min(1), to: z.string().min(1) }),
  z.object({ month: monthSchema, timeZone: timeZoneSchema }),
]);
export type ItemIdsQuery = z.infer<typeof itemIdsQuerySchema>;

export const selectableItemsSchema = z.object({
  /** In the list's order, as many as there are: what acting on them needs, and no more. */
  items: z.array(
    z.object({
      id: z.string(),
      /** As an item's own `canDelete`. */
      canDelete: z.boolean(),
    }),
  ),
});
export type SelectableItems = z.infer<typeof selectableItemsSchema>;
export type SelectableItem = SelectableItems['items'][number];
