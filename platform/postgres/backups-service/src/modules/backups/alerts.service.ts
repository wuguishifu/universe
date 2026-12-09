import { Injectable, Logger } from '@nestjs/common';

import { RedisCacheService } from '@libs/nest-redis-cache';
import { NotificationsClient } from '@platform/notifications-client-nest';
import { type Notification } from '@platform/notifications-contracts';

import { BackupConfigService } from '../../config/backup-config';
import { POSTGRES_BACKUPS_REDIS } from '../../config/redis-keys';

/**
 * Sends alerts on the `alerts` channel, at most once per `alerts.repeatAfter` for as long as the
 * same one holds. The checks run every few minutes, so without this a full bucket would alert each
 * time. Which alerts were sent is kept in Redis, so a restart doesn't send them again.
 */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private readonly redis: RedisCacheService,
    private readonly notifications: NotificationsClient,
    private readonly configService: BackupConfigService,
  ) {}

  /** Sends the alert `id` unless it was sent within `repeatAfter`. Returns whether it was sent. */
  public async raise(
    id: string,
    notification: Pick<Notification, 'title' | 'body' | 'priority'>,
  ): Promise<boolean> {
    const target = { key: POSTGRES_BACKUPS_REDIS.alerted, id };
    const claimed = await this.redis.tryAcquireLock({
      ...target,
      ttlSeconds: Math.ceil(
        this.configService.config.alerts.repeatAfter / 1000,
      ),
    });
    if (!claimed) return false;
    try {
      await this.notifications.send({ channel: 'alerts', ...notification });
    } catch (error) {
      // Not sent, so the next check should try again.
      await this.redis.delete(target);
      throw error;
    }
    this.logger.warn(`Alerted: ${notification.title}`);
    return true;
  }

  /** The alert `id` no longer holds, so the next time it does it's sent straight away. */
  public async clear(id: string): Promise<void> {
    await this.redis.delete({ key: POSTGRES_BACKUPS_REDIS.alerted, id });
  }
}
