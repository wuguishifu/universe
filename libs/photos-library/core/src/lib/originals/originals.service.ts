import { Injectable, Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { addCaptureDate } from '@libs/photos-library-media';

import { AlbumApiError } from '../common/album-error';
import { InjectPhotosLibraryConfig, type PhotosLibraryConfig } from '../config';
import { mediaFormat } from '../media/media-format';
import type { ItemRow } from '../store/db';
import { ItemsStore } from '../store/items.store';
import { uploadFormat } from '../uploads/upload-rules';

import { MAX_DATED_BYTES, mayLackDate } from './dated-original';

/**
 * Originals with when they were taken put in, for ones that don't say. The stored original never
 * changes: its checksum tells duplicates apart, and backups are copies of it. Any other original is
 * downloaded straight from S3 (`MediaSigner.signDownload`).
 */
@Injectable()
export class OriginalsService {
  private readonly logger = new Logger(OriginalsService.name);

  constructor(
    private readonly items: ItemsStore,
    private readonly s3: S3Service,
    @InjectPhotosLibraryConfig() private readonly config: PhotosLibraryConfig,
  ) {}

  /** The item's original, for someone who can see it, dated if it can be and wasn't. */
  public async dated(itemId: string, viewer: string): Promise<File> {
    const item = await this.items.visible(itemId, viewer);
    if (!item) {
      throw new AlbumApiError(404, 'not_found', `No item ${itemId}`);
    }
    if (item.originalSizeBytes > MAX_DATED_BYTES) {
      throw new AlbumApiError(
        413,
        'too_large',
        "The file is too big to add a date to: download the item's original.url",
      );
    }
    const original = await this.s3.getObjectRange({
      bucket: item.originalBucket,
      key: item.originalKey,
      start: 0,
      end: item.originalSizeBytes - 1,
    });
    const file = (await this.withDate(item, original)) ?? original;
    return new File([new Uint8Array(file)], item.fileName, {
      type:
        uploadFormat(item.fileName)?.contentType ?? 'application/octet-stream',
    });
  }

  private async withDate(
    item: ItemRow,
    original: Uint8Array,
  ): Promise<Uint8Array | undefined> {
    const lacking = mayLackDate({
      takenAtSource: item.takenAtSource,
      format: mediaFormat(item.originalKey),
      sizeBytes: item.originalSizeBytes,
    });
    if (!lacking) return undefined;
    try {
      return await addCaptureDate(
        original,
        item.takenAt.getTime(),
        this.config.defaultTimeZone,
      );
    } catch (error) {
      // Better the file without a date than no file.
      this.logger.warn(
        `Item ${item.id} was downloaded without its date: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  }
}
