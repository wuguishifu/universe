import { z } from 'zod';

import { defineRedisKeys, redisValue } from '@libs/redis-cache';

export const GATEWAY_REDIS = defineRedisKeys('webhooks-gateway', {
  /**
   * One key per registered instance, `<serviceName>:<uid>`, holding its serviceBaseUrl. Expires
   * unless the instance keeps re-registering.
   */
  registrations: redisValue('service-registry', z.string(), { perId: true }),
});
