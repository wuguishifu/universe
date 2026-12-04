import { Module } from '@nestjs/common';

import { ImageCopyStoreService } from './image-copy-store.service';
import { ImageCopyService } from './image-copy.service';

/** Copies images to S3 (ImageObjectsService, from ScraperModule, holds the bucket). */
@Module({
  providers: [ImageCopyStoreService, ImageCopyService],
  exports: [ImageCopyService],
})
export class ImagesModule {}
