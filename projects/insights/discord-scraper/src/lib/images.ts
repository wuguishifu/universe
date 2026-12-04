// Pure, with only type imports, so `node --test` can load it on Node's type stripping.
import type { APIAttachment, APIEmbed } from 'discord.js';

import type { InsightsImageKind } from '@projects/insights-db-schema';

/**
 * Bump whenever `extractImages` changes which images it finds or what it says about them: the bot
 * then redoes every stored message's insights.images rows on startup (dropping images that no
 * longer count, and copying and embedding new ones).
 */
export const IMAGE_EXTRACTOR_VERSION = 1;

/**
 * Smaller images are skipped: emoji, icons and slivers carry too little to search by, and their
 * vectors sit close to every query, so they'd crowd real matches out of the results.
 */
export const MIN_IMAGE_SIDE = 64;
export const MIN_IMAGE_PIXELS = 128 * 128;

/** Attachment types the copier can read (GIFs by their first frame). */
const IMAGE_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

/** One image of a message, as an insights.images row describes it. */
export type ExtractedImage = {
  /** The attachment's ID, or `embed-<index>` for a GIF embed. */
  sourceImageId: string;
  kind: InsightsImageKind;
  sourceUrl: string;
  width: number;
  height: number;
  contentType: string | null;
};

/** What `extractImages` reads of a message: Discord's `attachments` and `embeds`. */
export type ImageSource = {
  attachments?: readonly Partial<APIAttachment>[] | null;
  embeds?: readonly Partial<APIEmbed>[] | null;
};

/**
 * The images worth searching in a message: image attachments, and the still thumbnails of GIFs
 * that links unfurled into (Discord's `gifv` embeds, from Tenor, Klipy, imgur and the like), each
 * at least MIN_IMAGE_SIDE on its shorter side and MIN_IMAGE_PIXELS in all. Link previews (YouTube,
 * articles) aren't: they picture someone else's page, which the link's text already names. Bots'
 * messages aren't searched, so the caller skips them.
 */
export function extractImages(message: ImageSource): ExtractedImage[] {
  const images: ExtractedImage[] = [];
  for (const attachment of message.attachments ?? []) {
    const { id, url, width, height, content_type: contentType } = attachment;
    if (!id || !url || !contentType) continue;
    if (typeof width !== 'number' || typeof height !== 'number') continue;
    if (!IMAGE_CONTENT_TYPES.has(contentType.split(';')[0]?.trim() ?? '')) {
      continue;
    }
    if (!isBigEnough(width, height)) continue;
    images.push({
      sourceImageId: id,
      kind: 'attachment',
      sourceUrl: url,
      width,
      height,
      contentType,
    });
  }
  (message.embeds ?? []).forEach((embed, index) => {
    if (embed.type !== 'gifv') return;
    const thumbnail = embed.thumbnail;
    if (!thumbnail?.url) return;
    const { url, width, height } = thumbnail;
    if (typeof width !== 'number' || typeof height !== 'number') return;
    if (!isBigEnough(width, height)) return;
    images.push({
      sourceImageId: `embed-${index}`,
      kind: 'gif_embed',
      sourceUrl: url,
      width,
      height,
      contentType: null,
    });
  });
  return images;
}

function isBigEnough(width: number, height: number): boolean {
  return (
    Math.min(width, height) >= MIN_IMAGE_SIDE &&
    width * height >= MIN_IMAGE_PIXELS
  );
}

/**
 * Where an image's copies go in the images bucket: `<prefix>/master.webp` and
 * `<prefix>/thumb.webp`. From the message's and image's source IDs, which never change, so a row
 * that's deleted and found again reuses (and overwrites) the same objects.
 */
export function imageObjectKey(
  source: string,
  sourceMessageId: string,
  sourceImageId: string,
): string {
  return `${source}/${sourceMessageId}/${sourceImageId}`;
}

export const imageMasterKey = (objectKey: string) => `${objectKey}/master.webp`;
export const imageThumbKey = (objectKey: string) => `${objectKey}/thumb.webp`;
