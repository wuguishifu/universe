import { type JobsOptions } from 'bullmq';
import { z } from 'zod';

import {
  DEFAULT_QUEUE_CONFIG,
  type QueueConfig,
  type UniverseJob,
  type UniverseJobResult,
  type UniverseQueue,
} from '@libs/queue';

export const WEBHOOKS_GATEWAY_QUEUE_PREFIX = 'webhooks-gateway-queue';

/** One received webhook, to be sent to one registered instance. */
export type ForwardWebhookJobData = z.infer<typeof forwardWebhookJobSchema>;
export const forwardWebhookJobSchema = z.object({
  serviceName: z.string(),
  uid: z.string(),
  /** The base URL the instance was registered with when the webhook arrived. */
  serviceBaseUrl: z.string(),
  method: z.string(),
  /** What followed `/webhooks/<serviceName>` in the URL, including the query string. */
  path: z.string(),
  headers: z.record(z.string(), z.union([z.string(), z.array(z.string())])),
  /** The raw body, base64. */
  body: z.string().optional(),
});

export const WEBHOOKS_GATEWAY_QUEUE_CONFIG = {
  forward: {
    queueName: 'webhooks-gateway-forward',
    jobName: 'forward',
    jobSchema: forwardWebhookJobSchema,
    resultsSchema: z.discriminatedUnion('status', [
      z.object({ status: z.literal('forwarded'), responseStatus: z.number() }),
      /** The instance went away (or moved) before the webhook could be sent. */
      z.object({ status: z.literal('skipped') }),
    ]),
  },
} satisfies Record<string, QueueConfig>;

/**
 * Dev instances come and go, so retries are quick and few: one that's down for longer than this
 * has usually stopped heartbeating and is skipped anyway.
 */
export const FORWARD_JOB_OPTIONS: JobsOptions = {
  ...DEFAULT_QUEUE_CONFIG,
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
};

type GatewayQueueConfig = typeof WEBHOOKS_GATEWAY_QUEUE_CONFIG;
export type ForwardWebhookQueue = UniverseQueue<GatewayQueueConfig, 'forward'>;
export type ForwardWebhookJob = UniverseJob<GatewayQueueConfig, 'forward'>;
export type ForwardWebhookResult = UniverseJobResult<
  GatewayQueueConfig,
  'forward'
>;
