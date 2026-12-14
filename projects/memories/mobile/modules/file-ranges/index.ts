import { requireNativeModule } from 'expo';

/**
 * Byte ranges of local files, natively: what the upload queue would do slowly in JS. Ranges run
 * from `start` up to, not including, `end`. iOS only.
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
};

export const FileRanges = requireNativeModule<FileRangesModule>('FileRanges');
