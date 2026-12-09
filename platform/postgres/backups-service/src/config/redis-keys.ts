import { defineRedisKeys, redisLock } from '@libs/redis-cache';

export const POSTGRES_BACKUPS_REDIS = defineRedisKeys('postgres-backups', {
  /** Per alert ID: held for `alerts.repeatAfter` once that alert is sent. */
  alerted: redisLock('alerted', { perId: true }),
});
