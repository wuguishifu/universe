import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import {
  AlbumApiError,
  AlbumsService,
  OriginalsService,
} from '@libs/photos-library-core';
import { janktmRootRouter } from '@projects/janktm-contracts';

import { LegacyItemsStore } from './legacy-items.store';

const albums = janktmRootRouter.albums;
const items = janktmRootRouter.items;

/** The album's reads and edits, for signed-in users with a `janktm` grant. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class AlbumsController {
  constructor(
    private readonly albumsService: AlbumsService,
    private readonly originals: OriginalsService,
    private readonly legacyItems: LegacyItemsStore,
  ) {}

  @Implement(albums.list)
  public list(@UserId() userId: string) {
    return implement(albums.list).handler(() =>
      this.albumsService.list(userId),
    );
  }

  @Implement(albums.create)
  public create(@UserId() userId: string) {
    return implement(albums.create).handler(({ input: { body } }) =>
      this.albumsService.create(body, userId),
    );
  }

  @Implement(albums.getBySlug)
  public getBySlug(@UserId() userId: string) {
    return implement(albums.getBySlug).handler(
      ({
        input: {
          params: { slug },
        },
      }) => this.albumsService.getBySlug(slug, userId),
    );
  }

  @Implement(albums.update)
  public update(@UserId() userId: string) {
    return implement(albums.update).handler(
      ({
        input: {
          params: { albumId },
          body,
        },
      }) => this.albumsService.setHappenedAt(albumId, body.happenedAt, userId),
    );
  }

  @Implement(albums.items)
  public items(@UserId() userId: string) {
    return implement(albums.items).handler(
      ({
        input: {
          params: { albumId },
          query,
        },
      }) => this.albumsService.itemsPage(albumId, query, userId),
    );
  }

  @Implement(albums.months)
  public months(@UserId() userId: string) {
    return implement(albums.months).handler(({ input: { params, query } }) =>
      this.albumsService.months(params.albumId, query.timeZone, userId),
    );
  }

  @Implement(albums.itemIds)
  public itemIds(@UserId() userId: string) {
    return implement(albums.itemIds).handler(({ input: { params, query } }) =>
      this.albumsService.itemIds(params.albumId, query, userId),
    );
  }

  @Implement(items.get)
  public item(@UserId() userId: string) {
    return implement(items.get).handler(
      ({
        input: {
          params: { itemId },
          query,
        },
      }) => this.albumsService.item(itemId, userId, query.album),
    );
  }

  @Implement(items.original)
  public original(@UserId() userId: string) {
    return implement(items.original).handler(
      ({
        input: {
          params: { itemId },
        },
      }) => this.originals.dated(itemId, userId),
    );
  }

  @Implement(items.legacy)
  public legacyItem(@UserId() userId: string) {
    return implement(items.legacy).handler(
      async ({
        input: {
          params: { legacyId },
        },
      }) => {
        const found = await this.legacyItems.byLegacyId(legacyId);
        // Only for an item in an album the user can see, like every other read.
        if (
          !found ||
          !(await this.albumsService.canSee(found.albumId, userId))
        ) {
          throw new AlbumApiError(404, 'not_found', `No item ${legacyId}`);
        }
        return { itemId: found.itemId, albumSlug: found.albumSlug };
      },
    );
  }
}
