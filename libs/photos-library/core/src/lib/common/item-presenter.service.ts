import { Injectable } from '@nestjs/common';

import {
  ALBUM_PAGE_SIZE,
  type AlbumItem,
  type AlbumItemsPage,
  type AlbumItemSummary,
  type SelectableItems,
  type ItemMedia,
} from '@libs/photos-library-contracts';

import { mediaFormat } from '../media/media-format';
import { mayLackDate } from '../originals/dated-original';
import { ms } from '../store/db';
import type { ItemOwner, ItemRecord, PlacedItem } from '../store/items.store';

import { MediaSigner } from './media-signer.service';

/**
 * Items as the app gets them, with their media signed, for a signed-in user (`viewer`) who can see
 * them. `albumId` is the album they're shown in, or null in their uploader's library.
 */
@Injectable()
export class ItemPresenter {
  constructor(private readonly signer: MediaSigner) {}

  public async page(
    { items, total }: { items: ItemRecord[]; total: number },
    { page, pageSize }: { page: number; pageSize: number },
    albumId: string | null,
    viewer: string,
  ): Promise<AlbumItemsPage> {
    return {
      items: await Promise.all(
        items.map((item) => this.summary(item, albumId, viewer)),
      ),
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      total,
    };
  }

  /** Items to select. */
  public ids(found: ItemOwner[], viewer: string): SelectableItems {
    return {
      items: found.map((item) => ({
        id: item.id,
        canDelete: canDelete(item, viewer),
      })),
    };
  }

  public async item(
    { item, prev, next, position }: PlacedItem,
    albumId: string | null,
    viewer: string,
  ): Promise<AlbumItem> {
    const neighbor = async (other: ItemRecord | null) =>
      other && {
        id: other.id,
        display: await this.signer.media(other.derivatives.display),
      };
    const [media, prevItem, nextItem] = await Promise.all([
      this.media(item, albumId, viewer),
      neighbor(prev),
      neighbor(next),
    ]);
    return {
      ...media,
      prev: prevItem,
      next: nextItem,
      page: Math.floor(position / ALBUM_PAGE_SIZE) + 1,
    };
  }

  /** An item with everything to show it full size, on its own. */
  private async media(
    item: ItemRecord,
    albumId: string | null,
    viewer: string,
  ): Promise<ItemMedia> {
    const { derivatives: d } = item;
    const [summary, display, preview, originalUrl] = await Promise.all([
      this.summary(item, albumId, viewer),
      this.signer.media(d.display),
      this.signer.media(d.preview),
      this.signer.signDownload(
        { bucket: item.originalBucket, key: item.originalKey },
        item.fileName,
      ),
    ]);
    return {
      ...summary,
      display,
      preview,
      original: {
        url: originalUrl,
        sizeBytes: item.originalSizeBytes,
        mayLackDate: mayLackDate({
          takenAtSource: item.takenAtSource,
          format: mediaFormat(item.originalKey),
          sizeBytes: item.originalSizeBytes,
        }),
      },
    };
  }

  /** An item as a grid shows it. */
  public async summary(
    item: ItemRecord,
    albumId: string | null,
    viewer: string,
  ): Promise<AlbumItemSummary> {
    const [thumb, hover] = await Promise.all([
      this.signer.media(item.derivatives.thumb),
      this.signer.media(item.derivatives.hover),
    ]);
    return {
      id: item.id,
      albumId,
      kind: item.kind,
      isLivePhoto: item.motionKey !== null,
      name: item.fileName,
      takenAt: ms(item.takenAt),
      width: item.width,
      height: item.height,
      durationMs: item.durationMs,
      thumb,
      hover,
      canDelete: canDelete(item, viewer),
    };
  }
}

/** The rule `ItemsStore` enforces for deleting, moving and adding, for the app to show. */
function canDelete(
  { uploadedBy }: Pick<ItemOwner, 'uploadedBy'>,
  viewer: string,
): boolean {
  return uploadedBy === viewer;
}
