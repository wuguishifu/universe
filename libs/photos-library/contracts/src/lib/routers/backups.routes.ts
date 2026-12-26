import { z } from 'zod';

import { oc } from '../contract';
import { jobStatusSchema } from '../jobs';
import { retryBackupsSelectorSchema } from '../selectors';

/** Admin routes for items' backups. Unprefixed: an app mounts it (at `/backups`). */
export const backupsRoutes = {
  retry: oc
    .route({
      method: 'POST',
      path: '/retry',
      successStatus: 202,
      description:
        'Queues backups again: `{ "failed": true }` for every item whose backup failed, `{ "stuck": true }` for those still `queued` after a day (never queued, or never reported back), or `{ "itemIds": [...] }` for those items whatever their backups\' status (one that\'s there already is skipped, and saved again). Runs as a job; follow it with retryStatus.',
    })
    .input(z.object({ body: retryBackupsSelectorSchema }))
    .output(z.object({ retryId: z.string().optional() })),
  retryStatus: oc
    .route({ method: 'GET', path: '/retry/{id}' })
    .input(z.object({ params: z.object({ id: z.string().min(1) }) }))
    .output(
      jobStatusSchema(
        z.object({ selector: retryBackupsSelectorSchema }),
        z.object({ queued: z.number() }),
      ),
    )
    .errors({ NOT_FOUND: {} }),
};
