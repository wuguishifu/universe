import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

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

  @TsRestHandler(webhooksGatewayRootRouter.registry.register)
  public register() {
    return tsRestHandler(
      webhooksGatewayRootRouter.registry.register,
      async ({ body }) => {
        await this.registryService.register(body);
        return {
          status: 200,
          body: { ttlSeconds: REGISTRATION_TTL_SECONDS },
        };
      },
    );
  }

  @TsRestHandler(webhooksGatewayRootRouter.registry.deregister)
  public deregister() {
    return tsRestHandler(
      webhooksGatewayRootRouter.registry.deregister,
      async ({ body }) => {
        const deregistered = await this.registryService.deregister(body);
        return {
          status: 200,
          body: { deregistered },
        };
      },
    );
  }
}
