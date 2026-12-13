import { cronJobs } from 'convex/server';

import { internal } from './_generated/api';

const crons = cronJobs();

crons.interval(
  'fail stuck clipper clip jobs',
  { minutes: 5 },
  internal.clipper.clipJobs.failStuck,
);

crons.interval(
  'expire unused desktop sign-in codes',
  { hours: 1 },
  internal.access.desktopSignIn.expireStale,
);

export default crons;
