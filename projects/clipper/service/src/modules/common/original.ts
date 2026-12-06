import type { Doc } from '@platform/convex-contracts';

/** Whether an object is the clip's original: its size, and its CRC64-NVME if both have one. */
export function isClipOriginal(
  clip: Pick<Doc<'clipperClips'>, 'sizeBytes' | 'checksumCrc64nvme'>,
  head: { sizeBytes: number; checksumCrc64nvme?: string },
): boolean {
  if (clip.sizeBytes !== undefined && head.sizeBytes !== clip.sizeBytes) {
    return false;
  }
  return (
    !clip.checksumCrc64nvme ||
    !head.checksumCrc64nvme ||
    head.checksumCrc64nvme === clip.checksumCrc64nvme
  );
}
