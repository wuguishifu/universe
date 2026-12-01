import {
  CanActivate,
  ExecutionContext,
  Injectable,
  mixin,
  Type,
  UnauthorizedException,
} from '@nestjs/common';

import { timingSafeEqual } from 'node:crypto';

import { extractAuthTokenFromHeader } from '@libs/nest-core';

import {
  type EnvironmentSchema,
  EnvironmentService,
} from '../../config/environment';

export function TokenAuthGuard(
  envKey: keyof EnvironmentSchema,
): Type<CanActivate> {
  @Injectable()
  class TokenAuthGuardMixin implements CanActivate {
    constructor(private readonly environmentService: EnvironmentService) {}

    canActivate(context: ExecutionContext): boolean {
      const request = context.switchToHttp().getRequest();
      const token = extractAuthTokenFromHeader(request.headers);

      const expected = this.environmentService.environment[envKey];
      if (token && typeof expected === 'string' && safeEqual(token, expected)) {
        return true;
      }

      throw new UnauthorizedException();
    }
  }

  return mixin(TokenAuthGuardMixin);
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
