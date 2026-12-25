import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { UniverseProcessor } from '@libs/queue';

import {
  type ForwardWebhookJob,
  type ForwardWebhookResult,
  WEBHOOKS_GATEWAY_QUEUE_CONFIG,
} from '../../config/queue';
import { RegistryService } from '../registry/registry.service';

import { buildForwardUrl, isRetryableStatus } from './forwarding';

const FORWARD_TIMEOUT_MS = 15_000;
const MAX_LOGGED_RESPONSE_CHARS = 500;

/**
 * Sends one webhook to one registered instance. Network errors, 5xx, 408 and 429 are retried;
 * any other 4xx fails the job straight away.
 */
@UniverseProcessor(WEBHOOKS_GATEWAY_QUEUE_CONFIG, 'forward', {
  concurrency: 16,
})
export class ForwardWebhookProcessor extends WorkerHost {
  private readonly logger = new Logger(ForwardWebhookProcessor.name);

  constructor(private readonly registryService: RegistryService) {
    super();
  }

  override async process(
    job: ForwardWebhookJob,
  ): Promise<ForwardWebhookResult> {
    const { serviceName, uid, serviceBaseUrl, method, path, headers, body } =
      job.data;
    const instance = `${serviceName}/${uid}`;

    // Mostly matters on retries: an instance that stopped heartbeating (or moved) isn't coming back
    // at that address, so stop sending it there.
    const currentBaseUrl = await this.registryService.getBaseUrl(
      serviceName,
      uid,
    );
    if (currentBaseUrl !== serviceBaseUrl) {
      this.logger.log(
        `Skipping ${method} ${path} for ${instance}: no longer registered at ${serviceBaseUrl}`,
      );
      return { status: 'skipped' };
    }

    const url = buildForwardUrl(serviceBaseUrl, path);
    if (!url) {
      throw new UnrecoverableError(
        `${method} ${path} for ${instance} resolves outside ${serviceBaseUrl}`,
      );
    }
    const requestHeaders = new Headers();
    for (const [name, value] of Object.entries(headers)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        requestHeaders.append(name, item);
      }
    }
    const hasBody = body !== undefined && method !== 'GET' && method !== 'HEAD';

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: requestHeaders,
        body: hasBody ? Buffer.from(body, 'base64') : undefined,
        // A redirect is the instance's answer; following it would send the webhook somewhere else.
        redirect: 'manual',
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
    } catch (error) {
      // fetch only says "fetch failed"; the reason (ECONNREFUSED, a timeout...) is the cause.
      const reason =
        error instanceof Error && error.cause instanceof Error
          ? error.cause.message
          : String(error);
      throw new Error(`${method} ${url} for ${instance} failed: ${reason}`, {
        cause: error,
      });
    }

    if (response.status < 400) {
      await response.body?.cancel();
      this.logger.log(
        `Forwarded ${method} ${url} to ${instance}: ${response.status}`,
      );
      return { status: 'forwarded', responseStatus: response.status };
    }

    const responseText = (await response.text().catch(() => '')).slice(
      0,
      MAX_LOGGED_RESPONSE_CHARS,
    );
    const message = `${method} ${url} for ${instance} returned ${response.status}: ${responseText}`;
    if (isRetryableStatus(response.status)) {
      throw new Error(message);
    }
    throw new UnrecoverableError(message);
  }

  /** BullMQ emits this for every failed attempt, retried or not. */
  @OnWorkerEvent('failed')
  public onFailed(job: ForwardWebhookJob | undefined, error: Error) {
    if (!job) return;
    // By name, like isFinalFailure in @libs/nest-dead-letter, which this doesn't otherwise need.
    const isFinal =
      error.name === 'UnrecoverableError' ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    this.logger.warn(
      isFinal
        ? `Gave up after ${job.attemptsMade} attempt(s): ${error.message}`
        : `Attempt ${job.attemptsMade} failed, retrying: ${error.message}`,
    );
  }
}
