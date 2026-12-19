import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { AlbumApiError, AlbumsService } from '@libs/photos-library-core';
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
    private readonly legacyItems: LegacyItemsStore,
  ) {}

  @TsRestHandler(albums.list)
  public list(@UserId() userId: string) {
    return tsRestHandler(albums.list, async () => ({
      status: 200,
      body: await this.albumsService.list(userId),
    }));
  }

  @TsRestHandler(albums.create)
  public create(@UserId() userId: string) {
    return tsRestHandler(albums.create, async ({ body }) => ({
      status: 201,
      body: await this.albumsService.create(body, userId),
    }));
  }

  @TsRestHandler(albums.getBySlug)
  public getBySlug(@UserId() userId: string) {
    return tsRestHandler(albums.getBySlug, async ({ params: { slug } }) => ({
      status: 200,
      body: await this.albumsService.getBySlug(slug, userId),
    }));
  }

  @TsRestHandler(albums.update)
  public update(@UserId() userId: string) {
    return tsRestHandler(
      albums.update,
      async ({ params: { albumId }, body }) => ({
        status: 200,
        body: await this.albumsService.setHappenedAt(
          albumId,
          body.happenedAt,
          userId,
        ),
      }),
    );
  }

  @TsRestHandler(albums.items)
  public items(@UserId() userId: string) {
    return tsRestHandler(
      albums.items,
      async ({ params: { albumId }, query }) => ({
        status: 200,
        body: await this.albumsService.itemsPage(albumId, query, userId),
      }),
    );
  }

  @TsRestHandler(items.get)
  public item(@UserId() userId: string) {
    return tsRestHandler(items.get, async ({ params: { itemId }, query }) => ({
      status: 200,
      body: await this.albumsService.item(itemId, userId, query.album),
    }));
  }

  @TsRestHandler(items.legacy)
  public legacyItem(@UserId() userId: string) {
    return tsRestHandler(items.legacy, async ({ params: { legacyId } }) => {
      const found = await this.legacyItems.byLegacyId(legacyId);
      // Only for an item in an album the user can see, like every other read.
      if (!found || !(await this.albumsService.canSee(found.albumId, userId))) {
        throw new AlbumApiError(404, 'not_found', `No item ${legacyId}`);
      }
      return {
        status: 200,
        body: { itemId: found.itemId, albumSlug: found.albumSlug },
      };
    });
  }
}
