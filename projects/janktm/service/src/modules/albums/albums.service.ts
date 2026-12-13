import { Injectable } from '@nestjs/common';

import {
  ALBUM_PAGE_SIZE,
  type Album,
  type AlbumItem,
  type AlbumItemsPage,
  type AlbumItemSummary,
  MAX_ALBUM_TITLE_LENGTH,
} from '@projects/janktm-contracts';

import { type AlbumRecord, AlbumsStore } from '../../store/albums.store';
import { ms } from '../../store/db';
import { type ItemRecord, ItemsStore } from '../../store/items.store';
import { AlbumApiError } from '../common/album-error';
import { AlbumEvents } from '../common/album-events.service';
import { MediaSigner } from '../common/media-signer.service';

import { slugify } from './slugs';

const EARLIEST = Date.UTC(1900, 0, 1);
const LATEST = Date.UTC(2200, 0, 1);

/** The album's albums and items, as janktm-web reads them. */
@Injectable()
export class AlbumsService {
  constructor(
    private readonly albums: AlbumsStore,
    private readonly items: ItemsStore,
    private readonly signer: MediaSigner,
    private readonly events: AlbumEvents,
  ) {}

  public async list(): Promise<Album[]> {
    const albums = await this.albums.list();
    return await Promise.all(albums.map((album) => this.toAlbum(album)));
  }

  public async getBySlug(slug: string): Promise<Album> {
    const album = await this.albums.getBySlug(slug);
    if (!album) throw notFound(`No album ${slug}`);
    return await this.toAlbum(album);
  }

  /**
   * Makes an empty album to upload into. Its slug comes from the title, made unique, and doesn't
   * change with it.
   */
  public async create(args: {
    title: string;
    happenedAt?: number;
  }): Promise<Album> {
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
    });
    this.events.albumsChanged(albumId);
    return await this.get(albumId);
  }

  /** Sets when the album happened, or clears it so it sorts by when it was made. */
  public async setHappenedAt(
    albumId: string,
    happenedAt: number | null,
  ): Promise<Album> {
    const date = happenedAt === null ? null : validDate(happenedAt);
    if (!(await this.albums.setHappenedAt(albumId, date))) {
      throw notFound(`No album ${albumId}`);
    }
    this.events.albumsChanged(albumId);
    return await this.get(albumId);
  }

  public async itemsPage(
    albumId: string,
    { page, pageSize }: { page: number; pageSize: number },
  ): Promise<AlbumItemsPage> {
    const album = await this.albums.get(albumId);
    if (!album) throw notFound(`No album ${albumId}`);
    const { items, total } = await this.items.page(album.id, {
      page,
      pageSize,
    });
    return {
      items: await Promise.all(items.map((item) => this.toSummary(item))),
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      total,
    };
  }

  public async item(itemId: string): Promise<AlbumItem> {
    const found = await this.items.get(itemId);
    if (!found) throw notFound(`No item ${itemId}`);
    const { item, prev, next, position } = found;
    const { derivatives: d } = item;
    const neighbor = async (other: ItemRecord | null) =>
      other && {
        id: other.id,
        display: await this.signer.media(other.derivatives.display),
      };
    const [summary, display, preview, originalUrl, prevItem, nextItem] =
      await Promise.all([
        this.toSummary(item),
        this.signer.media(d.display),
        this.signer.media(d.preview),
        this.signer.signDownload(
          { bucket: item.originalBucket, key: item.originalKey },
          item.fileName,
        ),
        neighbor(prev),
        neighbor(next),
      ]);
    return {
      ...summary,
      display,
      preview,
      original: { url: originalUrl, sizeBytes: item.originalSizeBytes },
      prev: prevItem,
      next: nextItem,
      page: Math.floor(position / ALBUM_PAGE_SIZE) + 1,
    };
  }

  public async legacyItem(
    legacyId: string,
  ): Promise<{ itemId: string; albumSlug: string }> {
    const found = await this.items.byLegacyId(legacyId);
    if (!found) throw notFound(`No item ${legacyId}`);
    return found;
  }

  private async get(albumId: string): Promise<Album> {
    const album = await this.albums.get(albumId);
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

  private async toSummary(item: ItemRecord): Promise<AlbumItemSummary> {
    const [thumb, hover] = await Promise.all([
      this.signer.media(item.derivatives.thumb),
      this.signer.media(item.derivatives.hover),
    ]);
    return {
      id: item.id,
      albumId: item.albumId,
      kind: item.kind,
      isLivePhoto: item.motionKey !== null,
      name: item.fileName,
      takenAt: ms(item.takenAt),
      width: item.width,
      height: item.height,
      durationMs: item.durationMs,
      thumb,
      hover,
    };
  }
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
