import { oc } from './contract';
import { registryRouter } from './routers/registry.router';

export const webhooksGatewayRootRouter = oc.router({
  registry: registryRouter,
});
