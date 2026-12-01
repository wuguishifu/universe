import {
  Controller,
  InternalServerErrorException,
  Logger,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import type { IncomingHttpHeaders } from 'http';

import { financeWebhooksRouter } from '@projects/finance-contracts';

import { formatPlaidError } from '../plaid/plaid.service';

import { WebhookVerificationError } from './plaid-webhook-verification';
import { PlaidWebhooksService } from './plaid-webhooks.service';

type WebhookRequest = RawBodyRequest<{ headers: IncomingHttpHeaders }>;

/** No ConvexJwtGuard: Plaid has no user token, so each webhook's signature is checked instead. */
@Controller()
export class PlaidWebhooksController {
  private readonly logger = new Logger(PlaidWebhooksController.name);

  constructor(private readonly webhooks: PlaidWebhooksService) {}

  @TsRestHandler(financeWebhooksRouter.plaid)
  public plaid(@Req() request: WebhookRequest) {
    return tsRestHandler(financeWebhooksRouter.plaid, async ({ body }) => {
      // The signature covers the exact bytes Plaid sent (needs `rawBody: true` in main.ts).
      if (!request.rawBody) {
        throw new InternalServerErrorException('No raw body to verify');
      }
      const token = request.headers['plaid-verification'];
      try {
        await this.webhooks.verify(
          typeof token === 'string' ? token : undefined,
          request.rawBody,
        );
      } catch (error) {
        if (error instanceof WebhookVerificationError) {
          this.logger.warn(`Rejected a Plaid webhook: ${error.message}`);
          return {
            status: 401,
            body: { message: 'Invalid signature', code: 'INVALID_SIGNATURE' },
          };
        }
        // Couldn't get Plaid's key: a 500, so Plaid retries. Never the error itself, which can
        // carry the request's headers, secret included.
        this.logger.error(
          `Couldn't verify a Plaid webhook: ${formatPlaidError(error)}`,
        );
        throw new InternalServerErrorException();
      }

      // Plaid only waits 10 seconds, and a first transactions sync can take longer.
      void this.webhooks.handle(body);
      return { status: 200, body: { received: true } };
    });
  }
}
