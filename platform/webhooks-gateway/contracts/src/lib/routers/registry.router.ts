import z from 'zod';

import { oc } from '../contract';
import {
  deregisterRequestSchema,
  registerRequestSchema,
} from '../registration';

export const registryRouter = oc.router({
  register: oc
    .route({
      method: 'POST',
      path: '/register',
      description:
        'Register (or keep registered) an instance to receive webhooks for its service. Expires ' +
        'after REGISTRATION_TTL_SECONDS, so call it every REGISTRATION_HEARTBEAT_MS.',
    })
    .input(z.object({ body: registerRequestSchema }))
    .output(
      z.object({
        /** Seconds until the registration expires without another call. */
        ttlSeconds: z.number().int().positive(),
      }),
    ),
  deregister: oc
    .route({
      method: 'POST',
      path: '/deregister',
      description:
        "Remove an instance's registration now instead of letting it expire",
    })
    .input(z.object({ body: deregisterRequestSchema }))
    .output(
      z.object({
        /** False if it wasn't registered (or had already expired). */
        deregistered: z.boolean(),
      }),
    ),
});
