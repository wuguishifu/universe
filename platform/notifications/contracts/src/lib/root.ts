import { oc } from './contract';
import { notificationsRouter } from './routers/notifications.router';

export const notificationsRootRouter = oc.prefix('/api').router({
  notifications: notificationsRouter,
});
