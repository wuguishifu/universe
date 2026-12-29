import { Inject } from '@nestjs/common';

import type { PhotosLibrarySchema } from '@libs/photos-library-db-schema';

import type { AlbumAccess } from './access';
import type { Tx } from './store/db';

/**
 * The name the app registers its public S3 store under (`S3Module.forRoot(Async)`'s `name`): the
 * same store as the default one, as browsers reach it. URLs handed to browsers are signed for it,
 * since a presigned URL only works at the host it was signed for.
 */
export const PHOTOS_LIBRARY_PUBLIC_S3_STORE = 'public';

/** Where a library keeps its files, and how it reads them. */
export type PhotosLibraryConfig = {
  buckets: {
    /**
     * Where browsers upload to. Uploads are moved out once they're checked; the bucket should
     * expire anything left, and abort stale multipart uploads.
     */
    incoming: string;
    /** The originals, uploads under `.uploads/`. */
    originals: string;
    /** What's generated from them, under `<itemId>/`. */
    derived: string;
    /** Where backups-worker copies originals, at the same keys. Must be in its BACKUP_BUCKETS. */
    backup: string;
  };
  /**
   * The S3 store as browsers reach it, for signing their uploads: its public endpoint and the
   * credentials to sign with.
   */
  uploadSigning: {
    endpoint: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
  };
  /** For capture times without an offset (most EXIF), e.g. "America/Los_Angeles". */
  defaultTimeZone: string;
  /**
   * Whether an upload can leave out its album, for an app that shows people their own library
   * (`LibraryService`). Default false: nothing would show it.
   */
  uploadsWithoutAlbum?: boolean;
};

export type PhotosLibraryOptions = {
  /** The library's tables: any schema `createPhotosLibrarySchema` made, extra columns and all. */
  schema: PhotosLibrarySchema;
  config: PhotosLibraryConfig;
  /** Which albums each user can see. Default `EVERY_ALBUM`. */
  access?: AlbumAccess;
  /**
   * Runs in the transaction where an upload into an album becomes one of its items, or turns out to
   * be one it has: for an app that puts it somewhere more specific, which it noted in `start`'s
   * `saved`. Whether that changed anything.
   */
  uploadPlaced?: (
    tx: Tx,
    upload: { uploadId: string; albumId: string; itemId: string },
  ) => Promise<boolean>;
};

export const PHOTOS_LIBRARY_OPTIONS = Symbol('PHOTOS_LIBRARY_OPTIONS');
export const PHOTOS_LIBRARY_CONFIG = Symbol('PHOTOS_LIBRARY_CONFIG');

/** Injects the library's `PhotosLibraryConfig`. */
export const InjectPhotosLibraryConfig = () => Inject(PHOTOS_LIBRARY_CONFIG);
