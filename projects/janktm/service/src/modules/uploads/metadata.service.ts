import { Injectable } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';

import { EnvironmentService } from '../../config/environment';
import type { MediaInfo } from '../common/album-types';
import { withoutUndefined } from '../common/without-undefined';
import {
  captureTime,
  type CaptureClues,
  type TakenAtSource,
} from '../media/capture-time';
import type { MediaFormat } from '../media/media-format';
import { type MovieInfo, readMovieInfo } from '../media/movie-info';
import { readPhotoMetadata } from '../media/photo-metadata';

/** An upload's original, in the originals bucket. */
export type UploadedFile = {
  albumName: string;
  fileName: string;
  kind: 'photo' | 'video';
  format: MediaFormat;
  original: { bucket: string; key: string; sizeBytes: number };
  /** The file's last-modified time as the browser had it. */
  lastModified?: number;
};

export type ItemMetadata = {
  media: MediaInfo;
  takenAt: number;
  takenAtSource: TakenAtSource;
  /** Why some metadata couldn't be read; the item still gets the best capture time it can. */
  warning?: string;
};

/**
 * Reads what a file says about itself, without downloading it: EXIF through a presigned URL that
 * exifr reads in ranged chunks, and a movie's moov box with ranged GETs.
 */
@Injectable()
export class MetadataService {
  constructor(
    private readonly s3: S3Service,
    private readonly environmentService: EnvironmentService,
  ) {}

  public async read(file: UploadedFile): Promise<ItemMetadata> {
    const clues: CaptureClues = {
      fileName: file.fileName,
      albumName: file.albumName,
      lastModified: file.lastModified,
    };
    let media: MediaInfo = {};
    let warning: string | undefined;

    if (file.kind === 'video') {
      try {
        const movie = await this.movieInfo(file.original);
        media = withoutUndefined({
          width: movie.width,
          height: movie.height,
          durationMs: movie.durationMs,
          rotationDeg: movie.rotationDeg || undefined,
          hdr: movie.hdr,
        });
        clues.appleCreationDate = movie.appleCreationDate;
        clues.mvhdCreationTime = movie.creationTime;
      } catch (error) {
        warning = `moov: ${messageOf(error)}`;
      }
    } else if (file.format !== 'gif') {
      // exifr reads JPEG, HEIC and PNG; a GIF has no EXIF.
      try {
        const url = await this.s3.getSignedUrl(file.original);
        const photo = await readPhotoMetadata(url);
        media = withoutUndefined({
          width: photo.width,
          height: photo.height,
          orientation: photo.orientation,
        });
        clues.exifDateTime = photo.exifDateTime;
        clues.exifOffset = photo.exifOffset;
      } catch (error) {
        warning = `EXIF: ${messageOf(error)}`;
      }
    }

    const { takenAt, source } = captureTime(
      clues,
      this.environmentService.environment.albumDefaultTimeZone,
    );
    return {
      media,
      takenAt,
      takenAtSource: source,
      ...(warning ? { warning } : {}),
    };
  }

  private movieInfo(object: UploadedFile['original']): Promise<MovieInfo> {
    return readMovieInfo(object.sizeBytes, (start, end) =>
      this.s3.getObjectRange({
        bucket: object.bucket,
        key: object.key,
        start,
        end,
      }),
    );
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
