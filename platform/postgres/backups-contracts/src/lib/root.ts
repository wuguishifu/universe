import { z } from 'zod';

import { oc } from './contract';
import {
  overviewSchema,
  runSchema,
  storedBackupSchema,
  tablesReportSchema,
} from './status';

export const postgresBackupsRouter = oc.prefix('/api').router({
  overview: oc
    .route({
      method: 'GET',
      path: '/overview',
      description:
        "The bucket's size and each schedule's latest and next backup.",
    })
    .output(overviewSchema),
  backups: oc
    .route({
      method: 'GET',
      path: '/backups',
      description: 'Every backup in the bucket, newest first.',
    })
    .output(z.object({ backups: z.array(storedBackupSchema) })),
  runs: oc
    .route({
      method: 'GET',
      path: '/runs',
      description:
        'Recent backup jobs, including ones that failed, newest first.',
    })
    .output(z.object({ runs: z.array(runSchema) })),
  startRun: oc
    .route({
      method: 'POST',
      path: '/runs',
      successStatus: 202,
      description: "Backs up now, into the schedule's prefix.",
    })
    .input(z.object({ body: z.object({ schedule: z.string().min(1) }) }))
    .output(z.object({ jobId: z.string() }))
    .errors({ BAD_REQUEST: {} }),
  tables: oc
    .route({
      method: 'GET',
      path: '/tables',
      description:
        'Every table in the database and whether the backups hold its rows.',
    })
    .output(tablesReportSchema),
});
