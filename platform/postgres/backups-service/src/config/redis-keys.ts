import { z } from 'zod';

import { defineRedisKeys, redisLock, redisValue } from '@libs/redis-cache';

export const POSTGRES_BACKUPS_REDIS = defineRedisKeys('postgres-backups', {
  /**
   * Per alert, and per fingerprint for alerts that carry one: held for `alerts.repeatAfter` once
   * that alert is sent.
   */
  alerted: redisLock('alerted', { perId: true }),
  /** Per alert kind: which `alerted` lock it holds now, so clearing the kind can release it. */
  alertedAs: redisValue('alerted-as', z.string(), { perId: true }),
});
