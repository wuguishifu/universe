import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { timingSafeEqual } from 'crypto';

import { extractAuthTokenFromHeader } from '@libs/nest-core';

import { EnvironmentService } from '../config/environment';

/** Requires `Authorization: Bearer <API_TOKEN>`. */
@Injectable()
export class TokenAuthGuard implements CanActivate {
  constructor(private readonly environmentService: EnvironmentService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    if (isApiToken(request.headers, this.environmentService)) return true;
    throw new UnauthorizedException();
  }
}

/** Whether the request's bearer token is API_TOKEN. */
export function isApiToken(
  headers: Parameters<typeof extractAuthTokenFromHeader>[0],
  environmentService: EnvironmentService,
): boolean {
  const token = extractAuthTokenFromHeader(headers);
  return !!token && safeEqual(token, environmentService.environment.apiToken);
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
