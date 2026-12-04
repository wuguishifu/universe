import { Injectable, Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  errorMessage,
  imageMasterKey,
  imageThumbKey,
} from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';

/** Images' copies in the images bucket: a master and a thumbnail under each image's object key. */
@Injectable()
export class ImageObjectsService {
  private readonly logger = new Logger(ImageObjectsService.name);

  constructor(
    private readonly s3: S3Service,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
  ) {}

  get bucket(): string {
    return this.environmentService.environment.imagesBucket;
  }

  async put(
    objectKey: string,
    { master, thumb }: { master: Buffer; thumb: Buffer },
  ): Promise<void> {
    await Promise.all([
      this.s3.putObject({
        bucket: this.bucket,
        key: imageMasterKey(objectKey),
        data: master,
        contentType: 'image/webp',
      }),
      this.s3.putObject({
        bucket: this.bucket,
        key: imageThumbKey(objectKey),
        data: thumb,
        contentType: 'image/webp',
      }),
    ]);
  }

  /**
   * Deletes the copies of images whose rows are gone. Never throws: the rows can't come back, so a
   * failure is logged and reported (`image_object-delete-failed`) and the copies are left behind.
   */
  async remove(objectKeys: string[]): Promise<void> {
    if (objectKeys.length === 0) return;
    const keys = objectKeys.flatMap((key) => [
      imageMasterKey(key),
      imageThumbKey(key),
    ]);
    try {
      await this.s3.deleteObjects({ bucket: this.bucket, keys });
    } catch (error) {
      this.logger.error(
        `Couldn't delete the copies of ${objectKeys.length} images: ${errorMessage(error)}`,
      );
      this.trackingService.trackEvent({
        name: 'image_object-delete-failed',
        properties: { count: objectKeys.length },
        extra: { objectKeys, error: errorMessage(error) },
      });
    }
  }
}
