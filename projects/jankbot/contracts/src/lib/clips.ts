import { defineFlowService } from '@libs/queue';

import {
  JANKBOT_JOB_OPTIONS,
  JANKBOT_QUEUE_CONFIG,
  JANKBOT_QUEUE_PREFIX,
} from './queues';

/** How far back `/clip` can reach. */
export const CLIP_SECONDS = { min: 5, max: 120, default: 60 } as const;

/** The stitcher's half of `/clip`, as a step of the pipe the gateway adds and core ends. */
export const CLIP_BUILDER = defineFlowService({
  label: 'clip',
  prefix: JANKBOT_QUEUE_PREFIX,
  queue: JANKBOT_QUEUE_CONFIG.clips,
  defaultJobOptions: JANKBOT_JOB_OPTIONS.clips,
});
