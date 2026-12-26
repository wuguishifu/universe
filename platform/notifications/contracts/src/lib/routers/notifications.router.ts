import z from 'zod';

import { oc } from '../contract';
import {
  idempotencyKeySchema,
  notificationJobSchema,
} from '../types/notification';

export const notificationsRouter = oc.prefix('/notifications').router({
  send: oc
    .route({
      method: 'POST',
      path: '/',
      successStatus: 202,
      description:
        'Queue a notification for every device subscribed to its channel',
    })
    .input(
      z.object({
        body: notificationJobSchema.extend({
          idempotencyKey: idempotencyKeySchema.optional(),
        }),
      }),
    )
    .output(z.object({ jobId: z.string() })),
});
