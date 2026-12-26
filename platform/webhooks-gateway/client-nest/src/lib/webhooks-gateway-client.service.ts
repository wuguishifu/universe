import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { z } from 'zod';

import { randomUUID } from 'crypto';

import {
  REGISTRATION_HEARTBEAT_MS,
  type RegisterRequest,
  registerRequestSchema,
  webhooksGatewayRootRouter,
} from '@platform/webhooks-gateway-contracts';

import { type WebhooksGatewayClientConfig } from './config';
import { WEBHOOKS_GATEWAY_CLIENT_CONFIG } from './constants';

/** Well under the heartbeat, so a hung request can't overlap the next one. */
const REQUEST_TIMEOUT_MS = 10 * 1000;

/** Registers this instance with webhooks-gateway-service and keeps it registered (see the module). */
@Injectable()
export class WebhooksGatewayClient
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(WebhooksGatewayClient.name);

  /** Identifies this instance to the gateway. New on every start. */
  public readonly uid: string = randomUUID();

  private readonly registration: RegisterRequest;
  private readonly api: JsonifiedClient<
    ContractRouterClient<typeof webhooksGatewayRootRouter>
  >;
  private heartbeat: NodeJS.Timeout | undefined;
  /** Whether the last attempt succeeded, so only changes are logged instead of every heartbeat. */
  private registered: boolean | undefined;

  constructor(
    @Inject(WEBHOOKS_GATEWAY_CLIENT_CONFIG)
    config: WebhooksGatewayClientConfig,
  ) {
    // Fail at startup rather than with a 400 every heartbeat.
    const parsed = registerRequestSchema.safeParse({
      serviceName: config.serviceName,
      serviceBaseUrl: config.serviceBaseUrl,
      uid: this.uid,
    });
    if (!parsed.success) {
      throw new Error(
        `Invalid webhooks gateway registration:\n${z.prettifyError(parsed.error)}`,
      );
    }
    this.registration = parsed.data;

    this.api = createORPCClient(
      new OpenAPILink(webhooksGatewayRootRouter, {
        url: config.webhooksGatewayServiceUrl.replace(/\/+$/, ''),
        headers: {
          authorization: `Bearer ${config.webhooksGatewayServiceAuthToken}`,
        },
      }),
    );
  }

  public onApplicationBootstrap(): void {
    void this.register();
    this.heartbeat = setInterval(
      () => void this.register(),
      REGISTRATION_HEARTBEAT_MS,
    );
    // Don't keep the process alive if the app exits without shutdown hooks.
    this.heartbeat.unref();
  }

  /** Deregisters so the gateway stops forwarding now instead of when the registration expires. */
  public async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    try {
      await this.api.registry.deregister(
        { body: { serviceName: this.registration.serviceName, uid: this.uid } },
        { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
      );
    } catch (error) {
      this.logger.warn(
        `Couldn't deregister from the webhooks gateway (it expires on its own): ${errorMessage(error)}`,
      );
    }
  }

  /** Never throws: a failed heartbeat is retried by the next one. */
  private async register(): Promise<void> {
    const { serviceName, serviceBaseUrl } = this.registration;
    try {
      await this.api.registry.register(
        { body: this.registration },
        { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
      );
      if (!this.registered) {
        this.logger.log(
          `Registered with the webhooks gateway: /webhooks/${serviceName}/* → ${serviceBaseUrl}`,
        );
      }
      this.registered = true;
    } catch (error) {
      if (this.registered !== false) {
        this.logger.warn(
          `Couldn't register with the webhooks gateway, retrying every ${REGISTRATION_HEARTBEAT_MS / 1000}s: ${errorMessage(error)}`,
        );
      }
      this.registered = false;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
