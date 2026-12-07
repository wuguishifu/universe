'use server';

import { refresh } from 'next/cache';
import { z } from 'zod';

import { updateCutSchema } from '@projects/clipper-contracts';

import {
  failure,
  type Result,
  withClipperService,
} from '../clipper-service/client';

// Server actions for a cut's owner, forwarded to clipper-service as the signed-in user. A change
// refreshes the page, so its server components load the cut again.

const updateSchema = z.object({
  cutId: z.string().min(1),
  change: updateCutSchema,
});

/** Renames the cut, or makes it public or private. */
export async function updateCut(
  input: unknown,
): Promise<Result<{ visibilityVersion: number }>> {
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? 'Invalid change',
    };
  }
  const { cutId, change } = parsed.data;
  return await withClipperService('user', async (client) => {
    const response = await client.cuts.update({
      params: { cutId },
      body: change,
    });
    if (response.status === 404) {
      return {
        ok: false,
        message: "This clip is gone or isn't yours anymore.",
      };
    }
    if (response.status !== 200) return failure(response);
    refresh();
    return { ok: true, visibilityVersion: response.body.visibilityVersion };
  });
}
