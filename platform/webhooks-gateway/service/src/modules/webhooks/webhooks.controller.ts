import {
  All,
  Controller,
  HttpCode,
  NotFoundException,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { WEBHOOKS_PATH_PREFIX } from '@platform/webhooks-gateway-contracts';

import { forwardableHeaders, parseWebhookUrl } from './forwarding';
import { WebhooksService } from './webhooks.service';

/**
 * Receives `/webhooks/<service>/<endpoint>` with any method, body and headers, and queues it for
 * every registered instance of `<service>`. Plain decorators instead of ts-rest: the endpoint is a
 * wildcard and the body is never parsed (see body-parsers.ts), so there's nothing for a contract
 * to describe.
 *
 * Always 200 once queued, even with no instances registered: providers only need to know the
 * gateway has it. If queueing fails it's a 500, so the provider retries.
 */
@Controller(WEBHOOKS_PATH_PREFIX)
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @All([':service', ':service/*'])
  @HttpCode(200)
  public async receive(@Req() request: FastifyRequest): Promise<void> {
    const target = parseWebhookUrl(request.url, WEBHOOKS_PATH_PREFIX);
    if (!target) throw new NotFoundException();

    await this.webhooksService.fanOut({
      ...target,
      method: request.method,
      headers: forwardableHeaders(request.headers),
      body: Buffer.isBuffer(request.body) ? request.body : undefined,
    });
  }
}
