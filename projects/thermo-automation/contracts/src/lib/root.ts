import { oc } from './contract';
import { automationsRouter } from './routers/automations.router';
import { devicesRouter } from './routers/devices.router';
import { settingsRouter } from './routers/settings.router';
import { snapshotSchema, tickStatusSchema } from './snapshot';

export const thermoRootRouter = oc.prefix('/api').router({
  settings: settingsRouter,
  automations: automationsRouter,
  devices: devicesRouter,
  snapshot: oc
    .route({
      method: 'GET',
      path: '/snapshot',
      description: 'What /stream sends, for one-off reads.',
    })
    .output(snapshotSchema),
  status: oc.route({ method: 'GET', path: '/status' }).output(tickStatusSchema),
});
