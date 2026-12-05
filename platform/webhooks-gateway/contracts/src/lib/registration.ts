import z from 'zod';

/** How long a registration lasts without a heartbeat. */
export const REGISTRATION_TTL_SECONDS = 35;

/** How often a registered instance should call `/register` again to stay registered. */
export const REGISTRATION_HEARTBEAT_MS = 30 * 1000;

/** Webhooks for `<serviceName>` are received at `/webhooks/<serviceName>/<endpoint>`. */
export const WEBHOOKS_PATH_PREFIX = '/webhooks';

/**
 * Used in the URL path and the Redis key, so it's kept to characters that need no escaping in
 * either and can't contain the key's `:` separator.
 */
const registryIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "only letters, digits, '-' and '_'");

export const serviceNameSchema = registryIdSchema;

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export const registerRequestSchema = z.object({
  /** The `<service>` part of the webhook URL, e.g. `finance-service`. */
  serviceName: serviceNameSchema,
  /**
   * Where this instance is reachable from the cluster. A webhook to
   * `/webhooks/<serviceName>/<endpoint>` is forwarded to `<serviceBaseUrl>/<endpoint>`.
   */
  serviceBaseUrl: z
    .url({ protocol: /^https?$/ })
    // The endpoint is appended to the path, so there can't be anything after it.
    .refine((url) => !/[?#]/.test(url), 'no query string or fragment'),
  /** Identifies this instance, so several instances of one service can be registered at once. */
  uid: registryIdSchema,
});

export type DeregisterRequest = z.infer<typeof deregisterRequestSchema>;
export const deregisterRequestSchema = registerRequestSchema.pick({
  serviceName: true,
  uid: true,
});
