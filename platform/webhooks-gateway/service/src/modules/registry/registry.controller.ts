import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import {
  REGISTRATION_TTL_SECONDS,
  webhooksGatewayRootRouter,
} from '@platform/webhooks-gateway-contracts';

import { TokenAuthGuard } from '../../auth/guards/token-auth.guard';

import { RegistryService } from './registry.service';

/**
 * The gateway is public (behind the tunnel), so registering needs the API token: otherwise anyone
 * could register an address and receive webhooks, or point the gateway at anything in the cluster.
 */
@UseGuards(TokenAuthGuard('apiToken'))
@Controller()
export class RegistryController {
  constructor(private readonly registryService: RegistryService) {}

  @Implement(webhooksGatewayRootRouter.registry.register)
  public register() {
    return implement(webhooksGatewayRootRouter.registry.register).handler(
      async ({ input: { body } }) => {
        await this.registryService.register(body);
        return { ttlSeconds: REGISTRATION_TTL_SECONDS };
      },
    );
  }

  @Implement(webhooksGatewayRootRouter.registry.deregister)
  public deregister() {
    return implement(webhooksGatewayRootRouter.registry.deregister).handler(
      async ({ input: { body } }) => ({
        deregistered: await this.registryService.deregister(body),
      }),
    );
  }
}
