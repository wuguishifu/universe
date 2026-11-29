import {
  DynamicModule,
  Inject,
  InjectionToken,
  Module,
  ModuleMetadata,
  OptionalFactoryDependency,
} from '@nestjs/common';

import { S3_CONFIG, S3Props } from './s3';
import { S3Service } from './s3.service';

export type S3ModuleAsyncOptions = Pick<ModuleMetadata, 'imports'> & {
  /**
   * Registers another S3 store alongside the default one, injected with `@InjectS3(name)`. Leave it
   * out for the app's default store, injected as plain `S3Service`.
   */
  name?: string;
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Return null to register an unconfigured S3Service (see S3Service.isConfigured). */
  useFactory: (...args: never[]) => S3Props | null | Promise<S3Props | null>;
};

/** The injection token for the `S3Service` registered under `name`, or the default one's. */
export function getS3ServiceToken(name?: string): InjectionToken {
  return name ? `S3Service:${name}` : S3Service;
}

/** Injects the `S3Service` registered under `name` with `S3Module.forRoot(Async)`. */
export const InjectS3 = (name: string) => Inject(getS3ServiceToken(name));

@Module({})
export class S3Module {
  public static forRoot(
    config: S3Props | null,
    { name }: { name?: string } = {},
  ): DynamicModule {
    if (name) {
      return S3Module.named(name, [], [], () => config);
    }
    return {
      module: S3Module,
      global: true,
      providers: [{ provide: S3_CONFIG, useValue: config }, S3Service],
      exports: [S3Service],
    };
  }

  public static forRootAsync({
    name,
    imports = [],
    inject = [],
    useFactory,
  }: S3ModuleAsyncOptions): DynamicModule {
    if (name) {
      return S3Module.named(name, imports, inject, useFactory);
    }
    return {
      module: S3Module,
      global: true,
      imports,
      providers: [{ provide: S3_CONFIG, inject, useFactory }, S3Service],
      exports: [S3Service],
    };
  }

  /** Builds the service directly, so a named store's config can't be mixed up with S3_CONFIG. */
  private static named(
    name: string,
    imports: NonNullable<ModuleMetadata['imports']>,
    inject: (InjectionToken | OptionalFactoryDependency)[],
    useFactory: S3ModuleAsyncOptions['useFactory'],
  ): DynamicModule {
    const token = getS3ServiceToken(name);
    return {
      module: S3Module,
      global: true,
      imports,
      providers: [
        {
          provide: token,
          inject,
          useFactory: async (...args: never[]) =>
            new S3Service(await useFactory(...args)),
        },
      ],
      exports: [token],
    };
  }
}
