import { Injectable } from '@nestjs/common';
import { ConvexHttpClient } from 'convex/browser';

import { api } from '@platform/convex-contracts';

import { EnvironmentService } from '../../config/environment';

/**
 * Convex is only where users and their app grants live; finance's own data is in Postgres
 * (FinanceStoreService).
 */
@Injectable()
export class ConvexService {
  private readonly convexUrl: string;

  constructor(environmentService: EnvironmentService) {
    this.convexUrl = environmentService.environment.convexUrl;
  }

  /**
   * Whether the user `token` (a Convex Auth JWT) belongs to has a `finance` grant. Asked as that
   * user, so it needs no secret, and a revoked grant or deleted account takes effect immediately.
   */
  async canUseFinance(token: string): Promise<boolean> {
    const client = new ConvexHttpClient(this.convexUrl, { auth: token });
    const { status } = await client.query(api.access.viewer.status, {
      app: 'finance',
    });
    return status === 'ok';
  }
}
