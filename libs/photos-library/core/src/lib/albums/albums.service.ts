import { Injectable, Logger } from '@nestjs/common';

import {
  type Album,
  type AlbumItem,
  type AlbumItemsPage,
  type SelectableItems,
  type ItemIdsQuery,
  type ListMonths,
  MAX_ALBUM_TITLE_LENGTH,
} from '@libs/photos-library-contracts';

import { AlbumApiError } from '../common/album-error';
import { AlbumEvents } from '../common/album-events.service';
import { ItemPresenter } from '../common/item-presenter.service';
import { MediaSigner } from '../common/media-signer.service';
import { DeletesService } from '../deletes/deletes.service';
import { type AlbumRecord, AlbumsStore } from '../store/albums.store';
import { ms } from '../store/db';
import {
  type DeletedItems,
  ItemsStore,
  type ListPage,
} from '../store/items.store';

import { slugify } from './slugs';

const EARLIEST = Date.UTC(1900, 0, 1);
const LATEST = Date.UTC(2200, 0, 1);

/**
 * The library's albums and items, as its web app reads them, for a signed-in user (`viewer`): only
 * what the app's `AlbumAccess` lets them see.
 */
@Injectable()
export class AlbumsService {
  private readonly logger = new Logger(AlbumsService.name);

  constructor(
    private readonly albums: AlbumsStore,
    private readonly items: ItemsStore,
    private readonly signer: MediaSigner,
    private readonly presenter: ItemPresenter,
    private readonly events: AlbumEvents,
    private readonly deletes: DeletesService,
  ) {}

  public async list(viewer: string): Promise<Album[]> {
    const albums = await this.albums.list(viewer);
    return await Promise.all(albums.map((album) => this.toAlbum(album)));
  }

  /**
   * Whether `viewer` can see the album: for what the library doesn't serve itself, like a
   * subscription to the album's live events.
   */
  public async canSee(albumId: string, viewer: string): Promise<boolean> {
    return (await this.albums.get(albumId, viewer)) !== null;
  }

  public async getBySlug(slug: string, viewer: string): Promise<Album> {
    const album = await this.albums.getBySlug(slug, viewer);
    if (!album) throw notFound(`No album ${slug}`);
    return await this.toAlbum(album);
  }

  /**
   * Makes `viewer`'s empty album to upload into. Its slug comes from the title, made unique, and
   * doesn't change with it.
   */
  public async create(
    args: { title: string; happenedAt?: number },
    viewer: string,
  ): Promise<Album> {
    const title = args.title.trim();
    if (!title) throw new AlbumApiError(400, 'empty_title', 'Give it a title');
    if (title.length > MAX_ALBUM_TITLE_LENGTH) {
      throw new AlbumApiError(400, 'title_too_long', 'That title is too long');
    }
    const happenedAt =
      args.happenedAt === undefined ? undefined : validDate(args.happenedAt);
    const albumId = await this.albums.create({
      base: slugify(title),
      title,
      happenedAt,
      creatorId: viewer,
    });
    this.events.albumsChanged(albumId);
    return await this.get(albumId, viewer);
  }

  /** Sets when the album happened, or clears it so it sorts by when it was made. */
  public async setHappenedAt(
    albumId: string,
    happenedAt: number | null,
    viewer: string,
  ): Promise<Album> {
    const date = happenedAt === null ? null : validDate(happenedAt);
    if (!(await this.albums.setHappenedAt(albumId, date, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
    this.events.albumsChanged(albumId);
    return await this.get(albumId, viewer);
  }

  /**
   * Deletes an album for everyone who sees it, and none of its items: they stay in any other albums
   * they're in, and stay their uploader's. Only its owner can.
   */
  public async delete(albumId: string, viewer: string): Promise<void> {
    if (!(await this.canSee(albumId, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
    const result = await this.albums.delete(albumId, viewer);
    if (result === 'not_found') throw notFound(`No album ${albumId}`);
    if (result === 'not_owner') {
      throw new AlbumApiError(
        403,
        'not_owner',
        "Only the album's owner can delete it",
      );
    }
    this.itemsChanged([albumId]);
    for (const uploaderId of result.uploaderIds) {
      this.events.uploadsChanged(uploaderId);
    }
  }

  public async itemsPage(
    albumId: string,
    query: ListPage,
    viewer: string,
  ): Promise<AlbumItemsPage> {
    const album = await this.albums.get(albumId, viewer);
    if (!album) throw notFound(`No album ${albumId}`);
    return await this.presenter.page(
      await this.items.page(album.id, query),
      query,
      album.id,
      viewer,
    );
  }

  /** How many of `itemsPage`'s items were taken each month. */
  public async months(
    albumId: string,
    timeZone: string,
    viewer: string,
  ): Promise<ListMonths> {
    if (!(await this.canSee(albumId, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
    return { months: await this.items.months(albumId, timeZone) };
  }

  /**
   * Some of `itemsPage`'s items, to select. What they are now: a range is only ever read once, so
   * nothing added to it later is selected.
   */
  public async itemIds(
    albumId: string,
    which: ItemIdsQuery,
    viewer: string,
  ): Promise<SelectableItems> {
    if (!(await this.canSee(albumId, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
    const found = await this.items.ids(albumId, which);
    if (!found) throw notFound('One of those items is not in the album');
    return this.presenter.ids(found, viewer);
  }

  /** The item as it is in the album with the slug `inAlbum` (see `ItemsStore.get`). */
  public async item(
    itemId: string,
    viewer: string,
    inAlbum?: string,
  ): Promise<AlbumItem> {
    const found = await this.items.get(itemId, viewer, inAlbum);
    if (!found) throw notFound(`No item ${itemId}`);
    return await this.presenter.item(found, found.albumId, viewer);
  }

  /**
   * Deletes items of an album for good, from every album they're in, for everyone who sees those.
   * They're gone once this returns; their files go from S3 after, a few at a time. Copies in the
   * backup store stay, and so do their records. IDs that aren't the album's items (deleted already,
   * say) are skipped. Returns how many were deleted.
   *
   * Only whoever uploaded an item can delete it: if one isn't theirs, none are deleted.
   */
  public async deleteItems(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ deleted: number }> {
    if (!(await this.canSee(albumId, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
    return this.finishDelete(
      await this.items.delete(albumId, itemIds, viewer),
      viewer,
    );
  }

  /** What's left to do once `viewer`'s items are deleted (null if one wasn't theirs). */
  public finishDelete(
    result: DeletedItems | null,
    viewer: string,
  ): { deleted: number } {
    if (!result) {
      throw notUploader('Only whoever uploaded an item can delete it');
    }
    const { deleted, albumIds, toDelete } = result;
    if (deleted === 0) return { deleted };
    this.itemsChanged(albumIds);
    this.events.uploadsChanged(viewer);
    // Not awaited: the items are deleted either way, and upkeep queues what this doesn't.
    this.deletes.queue(toDelete).catch((error: unknown) => {
      this.logger.warn(
        `Couldn't queue ${toDelete.length} deletes: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    return { deleted };
  }

  /**
   * Takes items out of an album, for everyone who sees it. They stay in any other albums they're in,
   * and stay their uploader's. IDs that aren't the album's items are skipped. Returns how many were
   * taken out.
   *
   * The album's owner can take out any of them, and anyone else only what they uploaded: if one
   * isn't theirs, none are.
   */
  public async removeItems(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ removed: number }> {
    if (!(await this.canSee(albumId, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
    const result = await this.items.remove(albumId, itemIds, viewer);
    if (!result) {
      throw notUploader(
        "Only the album's owner can take out what someone else uploaded",
      );
    }
    const { removed, uploaderIds } = result;
    if (removed > 0) {
      this.itemsChanged([albumId]);
      for (const uploaderId of uploaderIds) {
        this.events.uploadsChanged(uploaderId);
      }
    }
    return { removed };
  }

  /**
   * Adds items to an album, for everyone who sees it. Any others they're in keep them. IDs that aren't
   * items are skipped. Files the album already has aren't added: their items' IDs are returned as
   * `duplicates`.
   *
   * Only whoever uploaded an item can add it, since that shows it to the album's members: if one isn't
   * theirs, none are added. The album only has to be one they see, as for uploading.
   */
  public async addItems(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ added: number; duplicates: string[] }> {
    if (!(await this.canSee(albumId, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
    const result = await this.items.add(albumId, itemIds, viewer);
    if (!result) throw notUploader('Only whoever uploaded an item can add it');
    if (result.added > 0) {
      this.itemsChanged([albumId]);
      this.events.uploadsChanged(viewer);
    }
    return result;
  }

  /**
   * Moves items to another album, for everyone who sees either. Any others they're in keep them. IDs
   * that aren't the album's items are skipped. Files the other album already has stay where they are:
   * their items' IDs are returned as `duplicates`.
   *
   * Only whoever uploaded an item can move it, since that shows it to the other album's members: if
   * one isn't theirs, none are moved. Putting it in the other takes only seeing it, as uploading does.
   */
  public async moveItems(
    albumId: string,
    { itemIds, toAlbumId }: { itemIds: string[]; toAlbumId: string },
    viewer: string,
  ): Promise<{ moved: number; duplicates: string[] }> {
    const [from, to] = await Promise.all([
      this.canSee(albumId, viewer),
      this.canSee(toAlbumId, viewer),
    ]);
    if (!from) throw notFound(`No album ${albumId}`);
    if (!to) throw notFound(`No album ${toAlbumId}`);
    if (albumId === toAlbumId) {
      throw new AlbumApiError(400, 'same_album', 'They are already there');
    }
    const result = await this.items.move(albumId, itemIds, toAlbumId, viewer);
    if (!result) throw notUploader('Only whoever uploaded an item can move it');
    if (result.moved > 0) {
      this.itemsChanged([albumId, toAlbumId]);
      this.events.uploadsChanged(viewer);
    }
    return result;
  }

  /** Says that these albums' items changed, and so what the album list shows of them. */
  private itemsChanged(albumIds: string[]): void {
    for (const albumId of albumIds) {
      this.events.albumChanged(albumId);
      this.events.albumsChanged(albumId);
    }
  }

  private async get(albumId: string, viewer: string): Promise<Album> {
    const album = await this.albums.get(albumId, viewer);
    if (!album) throw notFound(`No album ${albumId}`);
    return await this.toAlbum(album);
  }

  private async toAlbum(album: AlbumRecord): Promise<Album> {
    return {
      id: album.id,
      slug: album.slug,
      title: album.title,
      itemCount: album.itemCount,
      startAt: ms(album.startAt),
      endAt: ms(album.endAt),
      happenedAt: ms(album.happenedAt),
      addedAt: ms(album.createdAt),
      updatedAt: ms(album.updatedAt),
      cover: await this.signer.media(album.cover),
    };
  }
}

function notUploader(message: string): AlbumApiError {
  return new AlbumApiError(403, 'not_uploader', message);
}

function notFound(message: string): AlbumApiError {
  return new AlbumApiError(404, 'not_found', message);
}

/** A whole number of ms, in years photos could be from. */
function validDate(at: number): Date {
  if (!Number.isInteger(at) || at < EARLIEST || at > LATEST) {
    throw new AlbumApiError(
      400,
      'invalid_date',
      "That date doesn't look right",
    );
  }
  return new Date(at);
}
