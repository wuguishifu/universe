import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  type DiscordScraper,
  errorMessage,
  forEachConcurrently,
  ImageDecodeError,
  normalizeImage,
} from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import { InjectScraper } from '../scraper/scraper.module';

import {
  type ImageToCopy,
  ImageCopyStoreService,
} from './image-copy-store.service';
import { ImageObjectsService } from './image-objects.service';

const DOWNLOAD_TIMEOUT_MS = 30_000;

/** Statuses that mean the image is gone (or never was), so retrying won't help. */
const GONE_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 410]);

/** The image can't be copied, and trying again won't change that. */
class PermanentCopyError extends Error {}

type Outcome = 'copied' | 'failed' | 'deferred';

/**
 * Copies images to S3 every IMAGE_COPY_INTERVAL_MS, IMAGE_COPY_BATCH at a time, since Discord's
 * attachment URLs expire and the image worker reads from S3: refreshes attachment URLs (one call
 * for the batch), downloads, normalizes (a WebP master and thumbnail) and uploads. The sweep then
 * embeds the masters.
 *
 * An image that's gone or isn't an image is marked failed and left alone. Anything that might work
 * later (Discord, the image host or S3 unreachable) is left claimed, so it's tried again once the
 * claim's lease runs out.
 */
@Injectable()
export class ImageCopyService implements OnModuleDestroy {
  private readonly logger = new Logger(ImageCopyService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @InjectScraper() private readonly scraper: DiscordScraper,
    private readonly store: ImageCopyStoreService,
    private readonly objects: ImageObjectsService,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
  ) {}

  /** Starts copying, with one tick right away. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(
      () => void this.tick(),
      this.environmentService.environment.imageCopyIntervalMs,
    );
    void this.tick();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** One tick; overlapping calls share the one in progress. */
  tick(): Promise<void> {
    this.running ??= this.copyBatch()
      .catch((error) =>
        this.logger.error(`Copying images failed: ${errorMessage(error)}`),
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async copyBatch(): Promise<void> {
    const { imageCopyBatch, imageCopyConcurrency } =
      this.environmentService.environment;
    const batch = await this.store.claim(imageCopyBatch);
    if (batch.length === 0) return;
    const startedAt = Date.now();

    // Every attachment URL is refreshed, even a just-sent message's: one path, and one call.
    let refreshed: Map<string, string>;
    try {
      refreshed = await this.scraper.api.refreshAttachmentUrls(
        batch
          .filter((image) => image.kind === 'attachment')
          .map((image) => image.sourceUrl),
      );
    } catch (error) {
      this.logger.warn(
        `Couldn't refresh ${batch.length} images' URLs; trying again later: ${errorMessage(error)}`,
      );
      this.trackingService.trackEvent({
        name: 'image_copy-batch-failed',
        properties: { size: batch.length },
        extra: { error: errorMessage(error) },
      });
      return;
    }

    const outcomes: Record<Outcome, number> = {
      copied: 0,
      failed: 0,
      deferred: 0,
    };
    await forEachConcurrently(batch, imageCopyConcurrency, async (image) => {
      const url =
        image.kind === 'attachment'
          ? refreshed.get(image.sourceUrl)
          : image.sourceUrl;
      outcomes[await this.copy(image, url)]++;
    });

    const pending = await this.store.countPending();
    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `Copied ${outcomes.copied} of ${batch.length} images (${outcomes.failed} failed, ${outcomes.deferred} to retry, ${pending} still to copy) in ${durationMs}ms`,
    );
    this.trackingService.trackEvent({
      name: 'image_copy-batch-finished',
      properties: { size: batch.length },
      extra: { ...outcomes, pending, durationMs },
    });
  }

  private async copy(
    image: ImageToCopy,
    url: string | undefined,
  ): Promise<Outcome> {
    try {
      if (!url) {
        throw new PermanentCopyError(
          "Discord didn't refresh its URL (the attachment may be gone)",
        );
      }
      const source = await this.download(url);
      let normalized;
      try {
        normalized = await normalizeImage(source);
      } catch (error) {
        if (error instanceof ImageDecodeError) {
          throw new PermanentCopyError(error.message);
        }
        throw error;
      }
      await this.objects.put(image.objectKey, normalized);
      if (
        !(await this.store.markCopied(image.id, normalized.masterSha256)) &&
        !(await this.store.objectKeyInUse(image.objectKey))
      ) {
        // Its message was deleted or edited while this ran; its row (and so the delete that
        // would have taken these) is gone. Unless a newer row has the same key, whose copy these
        // may now be.
        await this.objects.remove([image.objectKey]);
      }
      return 'copied';
    } catch (error) {
      if (error instanceof PermanentCopyError) {
        await this.store.markFailed(image.id, error.message);
        return 'failed';
      }
      this.logger.warn(
        `Copying image ${image.id} failed; trying again later: ${errorMessage(error)}`,
      );
      return 'deferred';
    }
  }

  /** The image's bytes, at most IMAGE_DOWNLOAD_MAX_BYTES. */
  private async download(url: string): Promise<Buffer> {
    const maxBytes = this.environmentService.environment.imageDownloadMaxBytes;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const message = `${response.status} ${response.statusText} from ${new URL(url).host}`;
      throw GONE_STATUSES.has(response.status)
        ? new PermanentCopyError(message)
        : new Error(message);
    }
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
      await response.body?.cancel();
      throw new PermanentCopyError(`Over ${maxBytes} bytes`);
    }

    // Counted too, in case the length wasn't sent.
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    if (response.body) {
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        // Throwing ends the loop, which cancels the rest of the download.
        if (bytes > maxBytes)
          throw new PermanentCopyError(`Over ${maxBytes} bytes`);
        chunks.push(chunk);
      }
    }
    return Buffer.concat(chunks);
  }
}
