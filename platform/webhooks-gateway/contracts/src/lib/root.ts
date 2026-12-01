import { c } from './contract';
import { registryRouter } from './routers/registry.router';

export const webhooksGatewayRootRouter = c.router(
  {
    registry: registryRouter,
  },
  {
    strictStatusCodes: true,
  },
);
