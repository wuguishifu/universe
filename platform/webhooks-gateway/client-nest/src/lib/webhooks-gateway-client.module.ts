import {
  DynamicModule,
  InjectionToken,
  Module,
  ModuleMetadata,
  OptionalFactoryDependency,
  Provider,
} from '@nestjs/common';

import { type WebhooksGatewayClientConfig } from './config';
import { WEBHOOKS_GATEWAY_CLIENT_CONFIG } from './constants';
import { WebhooksGatewayClient } from './webhooks-gateway-client.service';

export type WebhooksGatewayClientModuleAsyncOptions = Pick<
  ModuleMetadata,
  'imports'
> & {
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  useFactory: (
    ...args: never[]
  ) => WebhooksGatewayClientConfig | Promise<WebhooksGatewayClientConfig>;
};

/**
 * Keeps this instance registered with webhooks-gateway-service while the app runs, so webhooks for
 * `serviceName` are forwarded to it. Registers on bootstrap, re-registers every
 * `REGISTRATION_HEARTBEAT_MS`, and deregisters on shutdown (with `app.enableShutdownHooks()`).
 *
 * It always registers once imported: whether it should (dev only) is up to the importing app.
 *
 * @example
 * imports: [
 *   ...(isDevelopment
 *     ? [WebhooksGatewayClientModule.forRootAsync({ inject: [EnvironmentService], useFactory: ... })]
 *     : []),
 * ]
 */
@Module({})
export class WebhooksGatewayClientModule {
  public static forRoot(config: WebhooksGatewayClientConfig): DynamicModule {
    return WebhooksGatewayClientModule.create([], {
      provide: WEBHOOKS_GATEWAY_CLIENT_CONFIG,
      useValue: config,
    });
  }

  public static forRootAsync({
    imports = [],
    inject = [],
    useFactory,
  }: WebhooksGatewayClientModuleAsyncOptions): DynamicModule {
    return WebhooksGatewayClientModule.create(imports, {
      provide: WEBHOOKS_GATEWAY_CLIENT_CONFIG,
      inject,
      useFactory,
    });
  }

  private static create(
    imports: NonNullable<ModuleMetadata['imports']>,
    configProvider: Provider,
  ): DynamicModule {
    return {
      module: WebhooksGatewayClientModule,
      imports,
      providers: [configProvider, WebhooksGatewayClient],
      exports: [WebhooksGatewayClient],
    };
  }
}
