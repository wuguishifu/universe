import { z } from 'zod';

import { c } from './contract';
import {
  errorSchema,
  overviewSchema,
  runSchema,
  storedBackupSchema,
  tablesReportSchema,
} from './status';

export const postgresBackupsRouter = c.router(
  {
    overview: {
      method: 'GET',
      path: '/overview',
      description:
        "The bucket's size and each schedule's latest and next backup.",
      responses: { 200: overviewSchema },
    },
    backups: {
      method: 'GET',
      path: '/backups',
      description: 'Every backup in the bucket, newest first.',
      responses: { 200: z.object({ backups: z.array(storedBackupSchema) }) },
    },
    runs: {
      method: 'GET',
      path: '/runs',
      description:
        'Recent backup jobs, including ones that failed, newest first.',
      responses: { 200: z.object({ runs: z.array(runSchema) }) },
    },
    startRun: {
      method: 'POST',
      path: '/runs',
      description: "Backs up now, into the schedule's prefix.",
      body: z.object({ schedule: z.string().min(1) }),
      responses: { 202: z.object({ jobId: z.string() }), 400: errorSchema },
    },
    tables: {
      method: 'GET',
      path: '/tables',
      description:
        'Every table in the database and whether the backups hold its rows.',
      responses: { 200: tablesReportSchema },
    },
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
