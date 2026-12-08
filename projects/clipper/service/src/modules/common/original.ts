import type { ClipRow } from '../../store/db';

/** Whether an object is the clip's original: its size, and its CRC64-NVME if both have one. */
export function isClipOriginal(
  clip: Pick<ClipRow, 'sizeBytes' | 'checksumCrc64nvme'>,
  head: { sizeBytes: number; checksumCrc64nvme?: string },
): boolean {
  if (clip.sizeBytes !== null && head.sizeBytes !== clip.sizeBytes) {
    return false;
  }
  return (
    !clip.checksumCrc64nvme ||
    !head.checksumCrc64nvme ||
    head.checksumCrc64nvme === clip.checksumCrc64nvme
  );
}
