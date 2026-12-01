import z from 'zod';

/**
 * Only read in development, where finance-service registers with webhooks-gateway-service to get
 * webhooks (see AppModule). Read before DI, since it decides what AppModule imports.
 */
export const webhooksGatewayEnvironmentSchema = z
  .object({
    webhooksGatewayServiceUrl: z.url(),
    webhooksGatewayServiceAuthToken: z.string().min(1),
    serviceBaseUrl: z.string().optional(),
    ngrokBaseUrl: z.string().optional(),
  })
  .check((ctx) => {
    if (!ctx.value.serviceBaseUrl && !ctx.value.ngrokBaseUrl) {
      ctx.issues.push({
        code: 'custom',
        message: 'Must include either `serviceBaseUrl` or `ngrokBaseUrl`',
        input: ctx.value,
      });
    }
  })
  .transform(({ ngrokBaseUrl, serviceBaseUrl, ...data }) => ({
    ...data,
    // this is checked by the `.check()` call
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    serviceBaseUrl: (ngrokBaseUrl ?? serviceBaseUrl)!,
  }));
