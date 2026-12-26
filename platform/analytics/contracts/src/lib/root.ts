import { oc } from './contract';
import { trackingRouter } from './routers/tracking.router';

export const analyticsRootRouter = oc.prefix('/api').router({
  tracking: trackingRouter,
});
