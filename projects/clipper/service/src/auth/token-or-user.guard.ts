import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';

import type { IncomingHttpHeaders } from 'http';

import { ConvexJwtGuard } from '@libs/nest-convex-auth';
import type { Id } from '@platform/convex-contracts';

import { EnvironmentService } from '../config/environment';

import { isApiToken } from './token-auth.guard';

/**
 * Who a request is from: a signed-in user, or clipper's own API token (no user), which can reach
 * every clip.
 */
export type Caller = { userId?: Id<'users'> };

type CallerRequest = { headers: IncomingHttpHeaders; userId?: Id<'users'> };

/**
 * Requires `Authorization: Bearer` with API_TOKEN, or a Convex Auth JWT whose user has a `clipper`
 * grant (ConvexJwtGuard: 401 without a valid session, 403 without the grant).
 */
@Injectable()
export class TokenOrUserGuard implements CanActivate {
  constructor(
    private readonly environmentService: EnvironmentService,
    private readonly convexJwtGuard: ConvexJwtGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CallerRequest>();
    if (isApiToken(request.headers, this.environmentService)) return true;
    return await this.convexJwtGuard.canActivate(context);
  }
}

/** The request's caller. Only use it on routes behind TokenOrUserGuard. */
export const CallerParam = createParamDecorator(
  (_: unknown, context: ExecutionContext): Caller => {
    const { userId } = context.switchToHttp().getRequest<CallerRequest>();
    return userId ? { userId } : {};
  },
);
