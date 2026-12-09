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

  /**
   * Sends the alert `kind` unless it was sent within `repeatAfter`. Returns whether it was sent.
   *
   * @param fingerprint What the alert is about, e.g. a hash of the tables it lists: a different
   * fingerprint is a new alert, sent straight away.
   */
  public async raise(
    kind: string,
    notification: Pick<Notification, 'title' | 'body' | 'priority'>,
    fingerprint?: string,
  ): Promise<boolean> {
    const id = fingerprint ? `${kind}:${fingerprint}` : kind;
    const ttlSeconds = Math.ceil(
      this.configService.config.alerts.repeatAfter / 1000,
    );
    // Set-if-absent, so two checks running at once send it once.
    const claimed = await this.redis.tryAcquireLock({
      key: POSTGRES_BACKUPS_REDIS.alerted,
      id,
      ttlSeconds,
    });
    if (!claimed) return false;

    try {
      const previous = await this.redis.get({
        key: POSTGRES_BACKUPS_REDIS.alertedAs,
        id: kind,
      });
      if (previous !== undefined && previous !== id) {
        // What the alert was about changed: what it was about before can alert again.
        await this.redis.delete({
          key: POSTGRES_BACKUPS_REDIS.alerted,
          id: previous,
        });
      }
      await this.redis.set({
        key: POSTGRES_BACKUPS_REDIS.alertedAs,
        id: kind,
        value: id,
        ttlSeconds,
      });
      await this.notifications.send({ channel: 'alerts', ...notification });
    } catch (error) {
      // Not sent, so the next check should try again: release what this call claimed. If Redis
      // is what failed, that may fail too, and the lock expires on its own after repeatAfter.
      await this.redis
        .delete({ key: POSTGRES_BACKUPS_REDIS.alerted, id })
        .catch(() => undefined);
      throw error;
    }
    this.logger.warn(`Alerted: ${notification.title}`);
    return true;
  }

  /** The alert `kind` no longer holds, so the next time it does it's sent straight away. */
  public async clear(kind: string): Promise<void> {
    const held = await this.redis.get({
      key: POSTGRES_BACKUPS_REDIS.alertedAs,
      id: kind,
    });
    await this.redis.delete({
      key: POSTGRES_BACKUPS_REDIS.alerted,
      id: held ?? kind,
    });
    await this.redis.delete({
      key: POSTGRES_BACKUPS_REDIS.alertedAs,
      id: kind,
    });
  }
}
