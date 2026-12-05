import { Injectable } from '@nestjs/common';

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';

import { S3ObjectNotFoundError, S3Service } from '@libs/nest-s3';
import type { EmbeddingImageInput } from '@platform/embeddings-contracts';

import { EnvironmentService } from '../../config/environment';

import {
  downloadImage,
  type GetObject,
  type ImageDownloadFailure,
} from './image-download';

/** Downloads a job's images from S3 for the embedder, which only reads local files. */
@Injectable()
export class ImageFilesService {
  private readonly root: string;
  private readonly maxBytes: number;

  constructor(
    private readonly s3: S3Service,
    environmentService: EnvironmentService,
  ) {
    const { embeddingImageWorkDir, embeddingImageMaxBytes } =
      environmentService.environment;
    this.root = path.resolve(embeddingImageWorkDir);
    this.maxBytes = embeddingImageMaxBytes;
  }

  /** A new dir for one job's images. Remove it with `remove` when the job ends. */
  public async createJobDir(): Promise<string> {
    await mkdir(this.root, { recursive: true });
    return mkdtemp(path.join(this.root, 'job-'));
  }

  public async remove(dir: string) {
    await rm(dir, { recursive: true, force: true });
  }

  /** See `downloadImage`. */
  public download(
    object: EmbeddingImageInput['content'],
    dest: string,
  ): Promise<ImageDownloadFailure | undefined> {
    return downloadImage(this.getObject, object, dest, this.maxBytes);
  }

  private readonly getObject: GetObject = async (object) => {
    try {
      return await this.s3.getObjectStream(object);
    } catch (error) {
      if (error instanceof S3ObjectNotFoundError) return undefined;
      throw error;
    }
  };
}
