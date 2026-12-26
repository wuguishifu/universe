import { z } from 'zod';

import { oc } from '../contract';
import {
  locationSchema,
  settingsSchema,
  updateSettingsSchema,
} from '../settings';

export const settingsRouter = oc.prefix('/settings').router({
  get: oc.route({ method: 'GET', path: '/' }).output(settingsSchema),
  update: oc
    .route({
      method: 'PATCH',
      path: '/',
      description:
        'Switching location triggers a tick so the new house shows up straight away.',
    })
    .input(z.object({ body: updateSettingsSchema }))
    .output(settingsSchema)
    .errors({ BAD_REQUEST: {} }),
  locations: oc
    .route({
      method: 'GET',
      path: '/locations',
      description: 'Every location on the Daikin account, with its devices.',
    })
    .output(locationSchema.array()),
});
