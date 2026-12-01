import { Inject, Injectable, Logger } from '@nestjs/common';

import { serviceNameSchema } from '@platform/webhooks-gateway-contracts';

import {
  type ForwardWebhookQueue,
  WEBHOOKS_GATEWAY_QUEUE_CONFIG,
} from '../../config/queue';
import { RegistryService } from '../registry/registry.service';

import { type ForwardedHeaders } from './forwarding';

export type ReceivedWebhook = {
  serviceName: string;
  method: string;
  path: string;
  headers: ForwardedHeaders;
  body?: Buffer;
};

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly registryService: RegistryService,
    @Inject(WEBHOOKS_GATEWAY_QUEUE_CONFIG.forward.queueName)
    private readonly forwardQueue: ForwardWebhookQueue,
  ) {}

  /**
   * Queues one forward per registered instance of the webhook's service and returns how many.
   * Nothing is queued if none is registered.
   */
  public async fanOut({
    serviceName,
    method,
    path,
    headers,
    body,
  }: ReceivedWebhook): Promise<number> {
    const description = `${method} /${serviceName}${path}`;
    // A name that couldn't have been registered has no instances; skip the scan.
    const instances = serviceNameSchema.safeParse(serviceName).success
      ? await this.registryService.listInstances(serviceName)
      : [];
    if (instances.length === 0) {
      this.logger.log(`Dropping ${description}: no instances registered`);
      return 0;
    }

    const encodedBody =
      body && body.length > 0 ? body.toString('base64') : undefined;
    await this.forwardQueue.addBulk(
      instances.map(({ uid, serviceBaseUrl }) => ({
        name: WEBHOOKS_GATEWAY_QUEUE_CONFIG.forward.jobName,
        data: {
          serviceName,
          uid,
          serviceBaseUrl,
          method,
          path,
          headers,
          body: encodedBody,
        },
      })),
    );
    this.logger.log(
      `Fanning out ${description} to ${instances.map(({ uid }) => uid).join(', ')}`,
    );
    return instances.length;
  }
}
