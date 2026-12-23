import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';

import type { IncomingHttpHeaders } from 'http';
import { createHash, timingSafeEqual } from 'node:crypto';

import { ConvexJwtGuard } from '@libs/nest-convex-auth';
import { extractAuthTokenFromHeader, getHeaderValue } from '@libs/nest-core';
import { ACTING_USER_HEADER } from '@projects/finance-contracts';

import { EnvironmentService } from '../../config/environment';

type UserRequest = { headers: IncomingHttpHeaders; userId?: string };

/**
 * For routes that only read a user's data. Requires `Authorization: Bearer` with either:
 * - a Convex Auth JWT whose user has a `finance` grant (ConvexJwtGuard); or
 * - API_TOKEN, from a service that has signed the user in itself and says who they are in
 *   ACTING_USER_HEADER. It's trusted about that, and the user's grant isn't checked, since that
 *   takes their own token.
 *
 * Either way `@UserId()` is the user.
 */
@Injectable()
export class TokenOrUserGuard implements CanActivate {
  constructor(
    private readonly environmentService: EnvironmentService,
    private readonly convexJwtGuard: ConvexJwtGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<UserRequest>();
    const { apiToken } = this.environmentService.environment;
    const token = extractAuthTokenFromHeader(request.headers);
    if (!apiToken || !token || !sameSecret(token, apiToken)) {
      return await this.convexJwtGuard.canActivate(context);
    }

    const userId = getHeaderValue(request.headers, ACTING_USER_HEADER);
    if (!userId) {
      throw new BadRequestException(`${ACTING_USER_HEADER} is missing`);
    }
    request.userId = userId;
    return true;
  }
}

/** Compares hashes, which are the same length, as timingSafeEqual needs. */
const sameSecret = (a: string, b: string) => timingSafeEqual(hash(a), hash(b));

const hash = (value: string) => createHash('sha256').update(value).digest();
