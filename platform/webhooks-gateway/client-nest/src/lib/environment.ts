import z from 'zod';

/**
 * Only read in development, where finance-service registers with webhooks-gateway-service to get
 * webhooks (see AppModule). Read before DI, since it decides what AppModule imports.
 */
export const webhooksGatewayEnvironmentSchema = z.object({
  webhooksGatewayServiceUrl: z.url(),
  webhooksGatewayServiceAuthToken: z.string().min(1),
  /**
   * Where the gateway, in the cluster, can reach this instance: the machine's Tailscale IP and
   * PORT, e.g. `http://100.64.0.1:3013`.
   */
  serviceBaseUrl: z.url(),
});
