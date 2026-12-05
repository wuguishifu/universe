import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from 'convex/server';
import { ConvexError } from 'convex/values';

import { EnvironmentService } from '../../config/environment';

/** A convex album function guarded by JANKTM_CONVEX_SECRET (platform/convex/app/convex/album/auth.ts). */
type AlbumFunction<Type extends 'query' | 'mutation'> = FunctionReference<
  Type,
  'public',
  { secret: string }
>;
type AlbumArgs<F extends AlbumFunction<'query' | 'mutation'>> = Omit<
  FunctionArgs<F>,
  'secret'
>;

/** Convex client that attaches janktm's secret to every call. */
@Injectable()
export class ConvexService implements OnModuleDestroy {
  private readonly client: ConvexHttpClient;
  private readonly secret: string;
  private readonly convexUrl: string;
  /** A WebSocket client, made by the first `subscribe`. */
  private socket: ConvexClient | undefined;

  constructor(environmentService: EnvironmentService) {
    const { convexUrl, janktmConvexSecret } = environmentService.environment;
    this.client = new ConvexHttpClient(convexUrl);
    this.secret = janktmConvexSecret;
    this.convexUrl = convexUrl;
  }

  /**
   * Calls `onUpdate` with the query's result now and whenever it changes, over one WebSocket that
   * reconnects by itself. Returns a function that stops it.
   */
  subscribe<F extends AlbumFunction<'query'>>(
    fn: F,
    args: AlbumArgs<F>,
    onUpdate: (result: FunctionReturnType<F>) => void,
    onError: (error: Error) => void,
  ): () => void {
    this.socket ??= new ConvexClient(this.convexUrl);
    // Widened like `query` below; the widened result type is `any`, which `onUpdate` takes.
    const ref: FunctionReference<'query'> = fn;
    const callback: (result: FunctionReturnType<typeof ref>) => void = onUpdate;
    return this.socket.onUpdate<typeof ref>(
      ref,
      this.withSecret(args),
      callback,
      onError,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.socket?.close();
  }

  query<F extends AlbumFunction<'query'>>(
    fn: F,
    args: AlbumArgs<F>,
  ): Promise<FunctionReturnType<F>> {
    // Callers get full typing from the signature; the client's conditional rest-args types
    // can't be resolved against a generic F, so call it with the widened reference.
    const ref: FunctionReference<'query'> = fn;
    return this.client.query(ref, this.withSecret(args));
  }

  mutation<F extends AlbumFunction<'mutation'>>(
    fn: F,
    args: AlbumArgs<F>,
  ): Promise<FunctionReturnType<F>> {
    const ref: FunctionReference<'mutation'> = fn;
    return this.client.mutation(ref, this.withSecret(args));
  }

  private withSecret(args: object): Record<string, unknown> {
    return { ...args, secret: this.secret };
  }
}

/** The `code` of a ConvexError thrown as `new ConvexError({ code })`, if that's what this is. */
export function convexErrorCode(error: unknown): string | undefined {
  if (!(error instanceof ConvexError)) return undefined;
  const data: unknown = error.data;
  return typeof data === 'object' && data && 'code' in data
    ? String(data.code)
    : undefined;
}
