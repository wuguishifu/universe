import { Injectable, Logger } from '@nestjs/common';

import { RedisCacheService } from '@libs/nest-redis-cache';
import {
  type DeregisterRequest,
  REGISTRATION_TTL_SECONDS,
  type RegisterRequest,
} from '@platform/webhooks-gateway-contracts';

import { GATEWAY_REDIS } from '../../config/redis-keys';

export type RegisteredInstance = {
  uid: string;
  serviceBaseUrl: string;
};

/** Neither part can contain `:` (see the contract's schemas), so the id splits unambiguously. */
const registrationId = (serviceName: string, uid: string) =>
  `${serviceName}:${uid}`;

/**
 * Which instances of each service want webhooks. Each registration is a Redis key that expires
 * REGISTRATION_TTL_SECONDS after the instance's last heartbeat.
 */
@Injectable()
export class RegistryService {
  private readonly logger = new Logger(RegistryService.name);

  constructor(private readonly redis: RedisCacheService) {}

  public async register({
    serviceName,
    serviceBaseUrl,
    uid,
  }: RegisterRequest): Promise<void> {
    await this.redis.set({
      key: GATEWAY_REDIS.registrations,
      id: registrationId(serviceName, uid),
      value: serviceBaseUrl,
      ttlSeconds: REGISTRATION_TTL_SECONDS,
    });
    // Every heartbeat lands here, so keep it out of the normal log.
    this.logger.debug(`Registered ${serviceName}/${uid} at ${serviceBaseUrl}`);
  }

  /** Returns whether the instance was registered. */
  public async deregister({
    serviceName,
    uid,
  }: DeregisterRequest): Promise<boolean> {
    const deleted = await this.redis.delete({
      key: GATEWAY_REDIS.registrations,
      id: registrationId(serviceName, uid),
    });
    if (deleted) this.logger.log(`Deregistered ${serviceName}/${uid}`);
    return deleted;
  }

  public getBaseUrl(
    serviceName: string,
    uid: string,
  ): Promise<string | undefined> {
    return this.redis.get({
      key: GATEWAY_REDIS.registrations,
      id: registrationId(serviceName, uid),
    });
  }

  /** Every live instance of a service. Scans Redis, which is fine at dev-webhook volumes. */
  public async listInstances(
    serviceName: string,
  ): Promise<RegisteredInstance[]> {
    const idPrefix = registrationId(serviceName, '');
    const registrations = await this.redis.getAll({
      key: GATEWAY_REDIS.registrations,
      idPrefix,
    });
    return [...registrations].map(([id, serviceBaseUrl]) => ({
      uid: id.slice(idPrefix.length),
      serviceBaseUrl,
    }));
  }
}
