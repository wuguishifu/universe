import { z } from 'zod';

import {
  itemMediaSchema,
  signedMediaSchema,
} from '@libs/photos-library-contracts';

import { oc } from '../contract';

/** How many threads a page has, unless the request asks for another number. */
export const THREADS_PAGE_SIZE = 50;
export const MAX_THREADS_PAGE_SIZE = 200;
/** Most items one call takes. */
export const MAX_THREAD_ITEMS = 500;
/** Thumbnails each thread in the list comes with, at most. */
export const THREAD_COVERS = 4;
export const MAX_THREAD_TITLE_LENGTH = 200;
export const MAX_THREAD_NOTE_LENGTH = 10_000;
export const MAX_THREAD_PEOPLE = 50;
export const MAX_PERSON_NAME_LENGTH = 100;

/**
 * - `screenshot`: part of the chat itself, read in order.
 * - `context`: a photo or video around it.
 */
export const THREAD_ITEM_ROLES = ['screenshot', 'context'] as const;
export const threadItemRoleSchema = z.enum(THREAD_ITEM_ROLES);
export type ThreadItemRole = z.infer<typeof threadItemRoleSchema>;

const threadFields = {
  id: z.string(),
  /** Null without one. */
  title: z.string().nullable(),
  note: z.string(),
  /** Who's in the chat, as the caller calls them. */
  people: z.array(z.string()),
  /** When it happened, set by hand. */
  happenedAt: z.number().nullable(),
  /**
   * What threads are sorted by: `happenedAt`, or without one, when its first screenshot (or else its
   * first item) was taken, or else when it was made.
   */
  date: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
};

export const threadSummarySchema = z.object({
  ...threadFields,
  /** Listed (ready) ones. */
  screenshotCount: z.number().int(),
  contextCount: z.number().int(),
  /** Thumbnails of its first items, screenshots before context (`THREAD_COVERS` at most). */
  covers: z.array(signedMediaSchema),
});
export type ThreadSummary = z.infer<typeof threadSummarySchema>;

export const threadSchema = z.object({
  ...threadFields,
  /** Both in order, and only listed (ready) ones: one still being processed shows up once it is. */
  screenshots: z.array(itemMediaSchema),
  context: z.array(itemMediaSchema),
});
export type Thread = z.infer<typeof threadSchema>;

const titleSchema = z.string().max(MAX_THREAD_TITLE_LENGTH).nullable();
const noteSchema = z.string().max(MAX_THREAD_NOTE_LENGTH);
const peopleSchema = z
  .array(z.string().max(MAX_PERSON_NAME_LENGTH))
  .max(MAX_THREAD_PEOPLE);
/** Whole milliseconds, in years a chat could be from. */
const dateSchema = z
  .number()
  .int()
  .min(Date.UTC(1900, 0, 1))
  .max(Date.UTC(2200, 0, 1));
const itemIdsSchema = z.array(z.string().min(1)).max(MAX_THREAD_ITEMS);
const newItemsSchema = z
  .array(z.object({ itemId: z.string().min(1), role: threadItemRoleSchema }))
  .max(MAX_THREAD_ITEMS);

const threadParams = z.object({ threadId: z.string() });

/**
 * The caller's threads: chats they've kept as screenshots, with photos and videos around them. Only
 * they can see them, and a thread only takes items they uploaded. Being in one doesn't take an item
 * out of its albums. Errors: `not_found` for a thread that isn't the caller's,
 * and `not_uploader` for an item that isn't.
 */
export const threadsRoutes = {
  list: oc
    .route({
      method: 'GET',
      path: '/',
      description: "A page of the caller's threads, newest first by `date`.",
    })
    .input(
      z.object({
        query: z.object({
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce
            .number()
            .int()
            .min(1)
            .max(MAX_THREADS_PAGE_SIZE)
            .default(THREADS_PAGE_SIZE),
        }),
      }),
    )
    .output(
      z.object({
        threads: z.array(threadSummarySchema),
        /** From 1. A page past the end has no threads. */
        page: z.number().int(),
        pageSize: z.number().int(),
        pageCount: z.number().int(),
        total: z.number().int(),
      }),
    ),
  create: oc
    .route({
      method: 'POST',
      path: '/',
      successStatus: 201,
      description:
        "Makes a thread, with its items in the order given for each role. An item given twice goes where it's first, and IDs that aren't items are skipped. If one isn't the caller's, no thread is made (`not_uploader`).",
    })
    .input(
      z.object({
        body: z.object({
          title: titleSchema.optional(),
          note: noteSchema.optional(),
          people: peopleSchema.optional(),
          happenedAt: dateSchema.nullable().optional(),
          items: newItemsSchema.default([]),
        }),
      }),
    )
    .output(threadSchema)
    .errors({ not_uploader: { status: 403 } }),
  get: oc
    .route({
      method: 'GET',
      path: '/{threadId}',
      description: 'A thread and everything in it.',
    })
    .input(z.object({ params: threadParams }))
    .output(threadSchema)
    .errors({ not_found: { status: 404 } }),
  update: oc
    .route({
      method: 'PATCH',
      path: '/{threadId}',
      description:
        'Edits what it says about the thread. Fields left out stay as they are; a null or blank `title` clears it, and a null `happenedAt` goes back to when its first screenshot was taken.',
    })
    .input(
      z.object({
        params: threadParams,
        body: z.object({
          title: titleSchema.optional(),
          note: noteSchema.optional(),
          people: peopleSchema.optional(),
          happenedAt: dateSchema.nullable().optional(),
        }),
      }),
    )
    .output(threadSchema)
    .errors({ not_found: { status: 404 } }),
  delete: oc
    .route({
      method: 'DELETE',
      path: '/{threadId}',
      successStatus: 204,
      description:
        "Deletes the thread, but none of its items: they stay in the caller's library and any albums.",
    })
    .input(z.object({ params: threadParams }))
    .output(z.void())
    .errors({ not_found: { status: 404 } }),
  addItems: oc
    .route({
      method: 'POST',
      path: '/{threadId}/items/add',
      description:
        "Adds items to the end of the thread, in the order given. Ones still being processed can be added, and show up once they're ready. Ones it has already stay where they are, and IDs that aren't items are skipped. If one isn't the caller's, none are added (`not_uploader`).",
    })
    .input(
      z.object({
        params: threadParams,
        body: z.object({ items: newItemsSchema.min(1) }),
      }),
    )
    .output(
      z.object({
        /** How many of them are in the thread now, and weren't. */
        added: z.number().int(),
      }),
    )
    .errors({ not_uploader: { status: 403 }, not_found: { status: 404 } }),
  removeItems: oc
    .route({
      method: 'POST',
      path: '/{threadId}/items/remove',
      description:
        "Takes items out of the thread. They aren't deleted. IDs that aren't in it are skipped.",
    })
    .input(
      z.object({
        params: threadParams,
        body: z.object({ itemIds: itemIdsSchema.min(1) }),
      }),
    )
    .output(
      z.object({
        /** How many of them were in the thread, and aren't now. */
        removed: z.number().int(),
      }),
    )
    .errors({ not_found: { status: 404 } }),
  arrangeItems: oc
    .route({
      method: 'PUT',
      path: '/{threadId}/items/order',
      description:
        "Puts the thread's items in this order, each with the role it's listed under, so one can change role too. IDs that aren't in the thread are skipped. Any it has that aren't listed (added meanwhile, or still being processed) keep their role, and go after the ones that are.",
    })
    .input(
      z.object({
        params: threadParams,
        body: z.object({ screenshots: itemIdsSchema, context: itemIdsSchema }),
      }),
    )
    .output(threadSchema)
    .errors({ not_found: { status: 404 } }),
};
