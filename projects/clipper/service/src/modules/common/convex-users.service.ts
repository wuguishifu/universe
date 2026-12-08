import { Injectable } from '@nestjs/common';
import { ConvexHttpClient } from 'convex/browser';

import { api } from '@platform/convex-contracts';

import { EnvironmentService } from '../../config/environment';

/** Users live in Convex (Convex Auth): what they've chosen to be shown as on what they share. */
@Injectable()
export class ConvexUsersService {
  private readonly client: ConvexHttpClient;

  constructor(environmentService: EnvironmentService) {
    this.client = new ConvexHttpClient(
      environmentService.environment.convexUrl,
    );
  }

  async displayName(userId: string): Promise<string | null> {
    return await this.client.query(api.users.displayName, { userId });
  }
}
