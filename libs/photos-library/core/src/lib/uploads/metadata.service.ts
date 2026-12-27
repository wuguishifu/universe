import { Injectable } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import {
  type MovieInfo,
  readMovieInfo,
  readPhotoMetadata,
} from '@libs/photos-library-media';

import type { MediaInfo } from '../common/album-types';
import { withoutUndefined } from '../common/without-undefined';
import { InjectPhotosLibraryConfig, type PhotosLibraryConfig } from '../config';
import {
  captureTime,
  type CaptureClues,
  type TakenAtSource,
} from '../media/capture-time';
import type { MediaFormat } from '../media/media-format';

/** An upload's original, in the originals bucket. */
export type UploadedFile = {
  /** Null for a file that isn't for an album. */
  albumName: string | null;
  fileName: string;
  kind: 'photo' | 'video';
  format: MediaFormat;
  original: S3File;
  /** A Live Photo's video, for a still that's one. */
  motion?: S3File;
  /** The file's last-modified time as the browser had it. */
  lastModified?: number;
  /** When its XMP sidecar says it was taken, in ms. */
  sidecarTakenAt?: number;
};

type S3File = { bucket: string; key: string; sizeBytes: number };

export type ItemMetadata = {
  media: MediaInfo;
  takenAt: number;
  takenAtSource: TakenAtSource;
  /** Why some metadata couldn't be read; the item still gets the best capture time it can. */
  warning?: string;
  /** The Live Photo IDs Apple gave the original and its motion, if they have them. */
  contentIdentifiers: { original?: string; motion?: string };
};

/**
 * Reads what a file says about itself, without downloading it: EXIF through a presigned URL that
 * exifr reads in ranged chunks, and a movie's moov box with ranged GETs.
 */
@Injectable()
export class MetadataService {
  constructor(
    private readonly s3: S3Service,
    @InjectPhotosLibraryConfig() private readonly config: PhotosLibraryConfig,
  ) {}

  public async read(file: UploadedFile): Promise<ItemMetadata> {
    const clues: CaptureClues = {
      fileName: file.fileName,
      albumName: file.albumName,
      lastModified: file.lastModified,
      sidecarTakenAt: file.sidecarTakenAt,
    };
    let media: MediaInfo = {};
    const warnings: string[] = [];
    const contentIdentifiers: ItemMetadata['contentIdentifiers'] = {};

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
        warnings.push(`moov: ${messageOf(error)}`);
      }
    } else if (file.format !== 'gif' && file.format !== 'bmp') {
      // exifr reads JPEG, HEIC, and PNG; GIFs and BMPs have no EXIF.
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
        contentIdentifiers.original = photo.contentIdentifier;
      } catch (error) {
        warnings.push(`EXIF: ${messageOf(error)}`);
      }
    }

    if (file.motion) {
      try {
        const motion = await this.movieInfo(file.motion);
        if (motion.hdr) media = { ...media, motionHdr: true };
        // A Live Photo's video has Apple's creation date, with the offset its EXIF may lack.
        clues.appleCreationDate = motion.appleCreationDate;
        contentIdentifiers.motion = motion.contentIdentifier;
      } catch (error) {
        warnings.push(`motion moov: ${messageOf(error)}`);
      }
    }

    const { takenAt, source } = captureTime(clues, this.config.defaultTimeZone);
    return {
      media,
      takenAt,
      takenAtSource: source,
      contentIdentifiers,
      ...(warnings.length > 0 ? { warning: warnings.join('; ') } : {}),
    };
  }

  private movieInfo(object: S3File): Promise<MovieInfo> {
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
