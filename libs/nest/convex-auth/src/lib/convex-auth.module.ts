import {
  type DynamicModule,
  type InjectionToken,
  Module,
  type ModuleMetadata,
  type OptionalFactoryDependency,
} from '@nestjs/common';

import { CONVEX_AUTH_CONFIG, type ConvexAuthConfig } from './config';
import { ConvexJwtGuard } from './convex-jwt.guard';

export type ConvexAuthModuleAsyncOptions = Pick<ModuleMetadata, 'imports'> & {
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  useFactory: (
    ...args: never[]
  ) => ConvexAuthConfig | Promise<ConvexAuthConfig>;
};

/** Provides ConvexJwtGuard, for routes called on behalf of a Convex Auth user. */
@Module({})
export class ConvexAuthModule {
  static forRootAsync({
    imports = [],
    inject = [],
    useFactory,
  }: ConvexAuthModuleAsyncOptions): DynamicModule {
    return {
      module: ConvexAuthModule,
      global: true,
      imports,
      providers: [
        { provide: CONVEX_AUTH_CONFIG, inject, useFactory },
        ConvexJwtGuard,
      ],
      exports: [CONVEX_AUTH_CONFIG, ConvexJwtGuard],
    };
  }
}
