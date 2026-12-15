// Only type imports (which Node strips), so specs can run this file on Node's type stripping.
import type {
  AlbumItemKind,
  DerivativeKind,
} from '@libs/photos-library-contracts';

/** An S3 object by location. */
export type S3Location = { bucket: string; key: string };

/** What the service read from an original's metadata. Everything's optional: files lie. */
export type MediaInfo = {
  /** As stored, before `orientation` or `rotationDeg`. */
  width?: number;
  height?: number;
  durationMs?: number;
  /** EXIF orientation, 1-8. */
  orientation?: number;
  /** A video's display rotation, in degrees clockwise. */
  rotationDeg?: number;
  /** A video with an HDR transfer function (HLG or PQ), which needs tone mapping. */
  hdr?: boolean;
  /** The same for a Live Photo's motion. */
  motionHdr?: boolean;
};

/** What it takes to build an item's ffmpeg job: the item, and its job's token and derivatives. */
export type JobInput = {
  itemId: string;
  token: string;
  kind: AlbumItemKind;
  original: S3Location;
  motion?: S3Location;
  media: MediaInfo;
  derivatives: DerivativeKind[];
};

/**
 * What it takes to queue an item's backup: its original, and its CRC64NVME, for backups-worker to
 * check what it copies against.
 */
export type BackupInput = {
  itemId: string;
  original: S3Location & { sizeBytes: number };
  checksumCrc64nvme: string;
};

/**
 * What an item gets: every kind gets stills, and anything that moves gets a hover loop and a
 * preview to play full screen (a Live Photo's from its motion).
 */
export function derivativesFor(
  kind: AlbumItemKind,
  hasMotion: boolean,
): DerivativeKind[] {
  if (kind === 'video' || hasMotion)
    return ['thumb', 'display', 'hover', 'preview'];
  return ['thumb', 'display'];
}
