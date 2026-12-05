import z from 'zod';

import { c } from '../contract';
import {
  deregisterRequestSchema,
  registerRequestSchema,
} from '../registration';

export const registryRouter = c.router({
  register: {
    method: 'POST',
    path: '/register',
    description:
      'Register (or keep registered) an instance to receive webhooks for its service. Expires ' +
      'after REGISTRATION_TTL_SECONDS, so call it every REGISTRATION_HEARTBEAT_MS.',
    body: registerRequestSchema,
    responses: {
      200: z.object({
        /** Seconds until the registration expires without another call. */
        ttlSeconds: z.number().int().positive(),
      }),
    },
  },
  deregister: {
    method: 'POST',
    path: '/deregister',
    description:
      "Remove an instance's registration now instead of letting it expire",
    body: deregisterRequestSchema,
    responses: {
      200: z.object({
        /** False if it wasn't registered (or had already expired). */
        deregistered: z.boolean(),
      }),
    },
  },
});
