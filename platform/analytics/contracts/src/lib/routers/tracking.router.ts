import z from 'zod';

import { oc } from '../contract';
import { trackingEventSchema } from '../types/tracking-event';

const okSchema = z.object({ status: z.literal('ok') });

export const trackingRouter = oc.prefix('/tracking').router({
  trackEvent: oc
    .route({
      method: 'POST',
      path: '/events',
      description: 'Track an analytics event',
    })
    .input(z.object({ body: trackingEventSchema }))
    .output(okSchema),
  trackEventBatch: oc
    .route({
      method: 'POST',
      path: '/events/batch',
      description: 'Track a batch of analytics events',
    })
    .input(z.object({ body: z.array(trackingEventSchema) }))
    .output(okSchema),
});
