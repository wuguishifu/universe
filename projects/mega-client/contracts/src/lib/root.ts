import { oc } from './contract';
import { accountRouter } from './routers/account.router';
import { transfersRouter } from './routers/transfers.router';
import { snapshotSchema } from './snapshot';

/** Every change answers with the snapshot it led to, which /stream also sends to everyone else. */
export const megaRootRouter = oc.prefix('/api').router({
  transfers: transfersRouter,
  account: accountRouter,
  snapshot: oc
    .route({
      method: 'GET',
      path: '/snapshot',
      description: 'What /stream sends, for one-off reads.',
    })
    .output(snapshotSchema),
});
