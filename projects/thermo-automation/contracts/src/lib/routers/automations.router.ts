import { z } from 'zod';

import { automationInputSchema, automationSchema } from '../automations';
import { oc } from '../contract';

const idParams = z.object({ id: z.coerce.number().int() });

/**
 * Automations for the selected location. Temperatures are kept as entered and only rounded to the
 * thermostat's step when applied.
 */
export const automationsRouter = oc.prefix('/automations').router({
  list: oc.route({ method: 'GET', path: '/' }).output(automationSchema.array()),
  create: oc
    .route({ method: 'POST', path: '/', successStatus: 201 })
    .input(z.object({ body: automationInputSchema }))
    .output(automationSchema)
    .errors({ BAD_REQUEST: {} }),
  update: oc
    .route({ method: 'PUT', path: '/{id}' })
    .input(z.object({ params: idParams, body: automationInputSchema }))
    .output(automationSchema)
    .errors({ BAD_REQUEST: {}, NOT_FOUND: {} }),
  remove: oc
    .route({ method: 'DELETE', path: '/{id}', successStatus: 204 })
    .input(z.object({ params: idParams }))
    .output(z.void())
    .errors({ NOT_FOUND: {} }),
});
