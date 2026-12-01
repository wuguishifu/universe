import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

import type { IncomingHttpHeaders } from 'http';

import { extractAuthTokenFromHeader } from '@libs/nest-core';
import type { Id } from '@platform/convex-contracts';

import { EnvironmentService } from '../config/environment';
import { ConvexService } from '../modules/common/convex.service';

type AuthedRequest = { headers: IncomingHttpHeaders; userId?: Id<'users'> };

/**
 * jose's codes for failing to get the JWKS (timeout, a non-200 or unparseable response, a malformed
 * set). Every other JOSEError is about the token itself.
 */
const KEY_FETCH_ERROR_CODES = new Set([
  'ERR_JWKS_TIMEOUT',
  'ERR_JWKS_INVALID',
  'ERR_JOSE_GENERIC',
]);

/**
 * Requires `Authorization: Bearer <JWT>` from Convex Auth (what `convexAuthNextjsToken()` returns in
 * finance-web), checked against the deployment's JWKS. The token's subject is `<userId>|<sessionId>`.
 * Accounts are shared by every app on the deployment, so the user also needs a `finance` grant
 * (platform/convex/app/convex/access), which is checked with convex on every request: 403 without.
 *
 * Signing out doesn't revoke a token that's already issued (they last an hour), but revoking the
 * grant or deleting the account takes effect on the next request.
 */
@Injectable()
export class ConvexJwtGuard implements CanActivate {
  private readonly logger = new Logger(ConvexJwtGuard.name);
  private readonly issuer: string;
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    environmentService: EnvironmentService,
    private readonly convexService: ConvexService,
  ) {
    this.issuer = environmentService.environment.convexSiteUrl;
    this.jwks = createRemoteJWKSet(
      new URL(`${this.issuer}/.well-known/jwks.json`),
    );
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const token = extractAuthTokenFromHeader(request.headers);
    if (!token) throw new UnauthorizedException();

    const userId = await this.verifiedUserId(token);
    if (!userId) throw new UnauthorizedException();
    // Not caught: if convex can't answer, fail the request rather than let it through.
    if (!(await this.convexService.canUseFinance(token))) {
      throw new ForbiddenException();
    }
    request.userId = userId;
    return true;
  }

  /**
   * Null for a token that doesn't verify (401). Throws 503 when the keys can't be fetched, which is
   * a Convex outage, not a bad session.
   */
  private async verifiedUserId(token: string): Promise<Id<'users'> | null> {
    let payload;
    try {
      ({ payload } = await jwtVerify(token, this.jwks, {
        issuer: this.issuer,
        audience: 'convex',
        algorithms: ['RS256'],
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Not a JOSEError: the request for the keys failed (connection refused, DNS, ...).
      if (
        !(error instanceof errors.JOSEError) ||
        KEY_FETCH_ERROR_CODES.has(error.code)
      ) {
        this.logger.error(`Couldn't get Convex's signing keys: ${message}`);
        throw new ServiceUnavailableException(
          "Couldn't check your session right now. Try again shortly.",
        );
      }
      this.logger.debug(`Rejected token: ${message}`);
      return null;
    }
    const [userId] = (payload.sub ?? '').split('|');
    if (!userId) {
      this.logger.debug('Rejected token: no subject');
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return userId as Id<'users'>;
  }
}

/** The user ConvexJwtGuard verified. Only use it on routes behind that guard. */
export const UserId = createParamDecorator(
  (_: unknown, context: ExecutionContext): Id<'users'> => {
    const { userId } = context.switchToHttp().getRequest<AuthedRequest>();
    if (!userId) throw new UnauthorizedException();
    return userId;
  },
);
