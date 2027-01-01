import { requireNativeModule } from 'expo';

/**
 * What the upload queue needs read from local files, natively: byte ranges, which JS would do slowly,
 * and Live Photo IDs. Ranges run from `start` up to, not including, `end`. iOS only.
 */
type FileRangesModule = {
  /** The range's CRC64NVME, base64, as S3 has it. */
  crc64nvme(uri: string, start: number, end: number): Promise<string>;
  /** Writes the range to `destination`, replacing anything there. */
  copyRange(
    uri: string,
    start: number,
    end: number,
    destination: string,
  ): Promise<void>;
  /**
   * The ID Apple gave a Live Photo's still and its video, the same in both. Null for a file without
   * one.
   */
  contentIdentifier(uri: string): Promise<string | null>;
};

export const FileRanges = requireNativeModule<FileRangesModule>('FileRanges');
