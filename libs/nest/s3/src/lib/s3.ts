export type S3Props = {
  /** Unset for AWS itself, where the SDK picks the endpoint from `region`. */
  endpoint?: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
  /**
   * Check every response's checksum the SDK's way. Off by default because Garage fails that check
   * on multipart objects (see `S3Service`). Turn it on for AWS.
   */
  strictChecksums?: boolean;
};

export const S3_CONFIG = 'S3_CONFIG';
