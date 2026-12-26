import { z } from 'zod';

import { change } from '../change';
import { oc } from '../contract';

export const accountRouter = oc.prefix('/account').router({
  login: change.route({ method: 'POST', path: '/login' }).input(
    z.object({
      body: z.object({
        email: z.email(),
        password: z.string().min(1),
        /** The 6-digit code, for accounts with two-factor authentication. */
        authCode: z
          .string()
          .regex(/^\d{6}$/, 'The code is 6 digits')
          .optional(),
      }),
    }),
  ),
  logout: change.route({ method: 'POST', path: '/logout' }),
});
