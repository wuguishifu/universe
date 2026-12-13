import { z } from 'zod';

import { c } from '../contract';
import { errorSchema, jobStatusSchema } from '../jobs';
import { retryBackupsSelectorSchema } from '../selectors';

/** Admin routes for items' backups. Unprefixed: an app mounts it (at `/backups`). */
export const backupsRoutes = c.router({
  retry: {
    method: 'POST',
    path: '/retry',
    description:
      'Queues backups again: `{ "failed": true }` for every item whose backup failed, `{ "stuck": true }` for those still `queued` after a day (never queued, or never reported back), or `{ "itemIds": [...] }` for those items whatever their backups\' status (one that\'s there already is skipped, and saved again). Runs as a job; follow it with retryStatus.',
    body: retryBackupsSelectorSchema,
    responses: {
      202: z.object({ retryId: z.string().optional() }),
    },
  },
  retryStatus: {
    method: 'GET',
    path: '/retry/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: {
      200: jobStatusSchema(
        z.object({ selector: retryBackupsSelectorSchema }),
        z.object({ queued: z.number() }),
      ),
      404: errorSchema,
    },
  },
});
