import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { IncomingHttpHeaders } from 'http';

import { ConvexJwtGuard } from '@libs/nest-convex-auth';
import { extractAuthTokenFromHeader } from '@libs/nest-core';

type ViewerRequest = { headers: IncomingHttpHeaders; userId?: string };

/**
 * For routes anyone can call, which show a signed-in user more: with a Convex Auth JWT whose user
 * has a `clipper` grant, `OptionalUserId` is that user; with no token, or one that doesn't check
 * out (expired, or no grant), the caller is anonymous rather than refused.
 */
@Injectable()
export class OptionalUserGuard implements CanActivate {
  constructor(private readonly convexJwtGuard: ConvexJwtGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ViewerRequest>();
    if (!extractAuthTokenFromHeader(request.headers)) return true;
    try {
      return await this.convexJwtGuard.canActivate(context);
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ForbiddenException
      ) {
        delete request.userId;
        return true;
      }
      // Convex couldn't be asked: fail rather than show a signed-in user less than they expect.
      throw error;
    }
  }
}

/** The signed-in user OptionalUserGuard found, or null for an anonymous caller. */
export const OptionalUserId = createParamDecorator(
  (_: unknown, context: ExecutionContext): string | null =>
    context.switchToHttp().getRequest<ViewerRequest>().userId ?? null,
);
