import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConvexHttpClient } from 'convex/browser';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

import type { IncomingHttpHeaders } from 'http';

import { extractAuthTokenFromHeader } from '@libs/nest-core';
import { api, type Id } from '@platform/convex-contracts';

import {
  CONVEX_AUTH_CONFIG,
  type ConvexApp,
  type ConvexAuthConfig,
} from './config';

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
 * a Next app), checked against the deployment's JWKS. The token's subject is `<userId>|<sessionId>`.
 * Accounts are shared by every app on the deployment, so the user also needs a grant for the
 * module's `app` (platform/convex/app/convex/access), which is checked with Convex on every
 * request: 403 without.
 *
 * Signing out doesn't revoke a token that's already issued (they last an hour), but revoking the
 * grant or deleting the account takes effect on the next request.
 */
@Injectable()
export class ConvexJwtGuard implements CanActivate {
  private readonly logger = new Logger(ConvexJwtGuard.name);
  private readonly issuer: string;
  private readonly convexUrl: string;
  private readonly app: ConvexApp;
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(@Inject(CONVEX_AUTH_CONFIG) config: ConvexAuthConfig) {
    this.issuer = config.convexSiteUrl.replace(/\/+$/, '');
    this.convexUrl = config.convexUrl;
    this.app = config.app;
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
    if (!(await this.hasGrant(token))) throw new ForbiddenException();
    request.userId = userId;
    return true;
  }

  /**
   * Whether the user `token` belongs to has a grant for the app. Asked as that user, so it needs
   * no secret, and a revoked grant or deleted account takes effect immediately.
   */
  private async hasGrant(token: string): Promise<boolean> {
    const client = new ConvexHttpClient(this.convexUrl, { auth: token });
    const { status } = await client.query(api.access.viewer.status, {
      app: this.app,
    });
    return status === 'ok';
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
