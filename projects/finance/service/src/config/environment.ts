import { z } from 'zod';

import {
  baseEnvironmentSchema,
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';

export type EnvironmentSchema = z.infer<typeof environmentSchema>;
export const environmentSchema = baseEnvironmentSchema.extend({
  plaidClientId: z.string().min(1),
  plaidClientSecret: z.string().min(1),
  /** Must match plaidClientSecret: Plaid issues a different secret per environment. */
  plaidEnv: z.enum(['sandbox', 'production']).default('sandbox'),
  /**
   * Where Plaid sends every item's webhooks: this service's `POST /api/webhooks/plaid`, at an
   * address Plaid can reach. New items are linked with it, and items with a different one are moved
   * to it at startup. Unset, items get no webhooks and only refresh on Refresh.
   */
  plaidWebhookUrl: z.string().optional(),
  /**
   * 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts Plaid access tokens before
   * they're stored. Only this service has it.
   */
  plaidTokenKey: z
    .string()
    .min(1)
    .transform((value, ctx) => {
      const key = Buffer.from(value, 'base64');
      if (key.length !== 32) {
        ctx.addIssue({
          code: 'custom',
          message: 'PLAID_TOKEN_KEY must be 32 bytes, base64-encoded',
        });
        return z.NEVER;
      }
      return key;
    }),

  /**
   * Lets another service read a user's data without their session (see TokenOrUserGuard). Unset,
   * only users can.
   */
  apiToken: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.string().min(32).optional()),

  /** Finance's tables are in the `finance` schema. */
  universeDbConnectionString: z.string().min(1),

  /** For checking users' `finance` grants. */
  convexUrl: z.url(),
  /** Convex Auth's JWT issuer; its JWKS is at /.well-known/jwks.json. */
  convexSiteUrl: z.url().transform((value) => value.replace(/\/+$/, '')),
});

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
