import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { AlbumsService } from '@libs/photos-library-core';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { MembersService } from './members.service';

const albums = memoriesRootRouter.albums;
const items = memoriesRootRouter.items;

/**
 * Albums and their items, for signed-in users with a `memories` grant: only the albums each one owns
 * or was added to.
 */
@UseGuards(ConvexJwtGuard)
@Controller()
export class AlbumsController {
  constructor(
    private readonly albumsService: AlbumsService,
    private readonly membersService: MembersService,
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

  @TsRestHandler(albums.addItems)
  public addItems(@UserId() userId: string) {
    return tsRestHandler(
      albums.addItems,
      async ({ params: { albumId }, body: { itemIds } }) => ({
        status: 200,
        body: await this.albumsService.addItems(albumId, itemIds, userId),
      }),
    );
  }

  @TsRestHandler(albums.deleteItems)
  public deleteItems(@UserId() userId: string) {
    return tsRestHandler(
      albums.deleteItems,
      async ({ params: { albumId }, body: { itemIds } }) => ({
        status: 200,
        body: await this.albumsService.deleteItems(albumId, itemIds, userId),
      }),
    );
  }

  @TsRestHandler(albums.removeItems)
  public removeItems(@UserId() userId: string) {
    return tsRestHandler(
      albums.removeItems,
      async ({ params: { albumId }, body: { itemIds } }) => ({
        status: 200,
        body: await this.albumsService.removeItems(albumId, itemIds, userId),
      }),
    );
  }

  @TsRestHandler(albums.moveItems)
  public moveItems(@UserId() userId: string) {
    return tsRestHandler(
      albums.moveItems,
      async ({ params: { albumId }, body }) => ({
        status: 200,
        body: await this.albumsService.moveItems(albumId, body, userId),
      }),
    );
  }

  @TsRestHandler(albums.members)
  public members(@UserId() userId: string) {
    return tsRestHandler(albums.members, async ({ params: { albumId } }) => ({
      status: 200,
      body: await this.membersService.list(albumId, userId),
    }));
  }

  @TsRestHandler(albums.addMember)
  public addMember(@UserId() userId: string) {
    return tsRestHandler(albums.addMember, async ({ params }) => ({
      status: 200,
      body: await this.membersService.add(
        params.albumId,
        params.userId,
        userId,
      ),
    }));
  }

  @TsRestHandler(albums.removeMember)
  public removeMember(@UserId() userId: string) {
    return tsRestHandler(albums.removeMember, async ({ params }) => {
      await this.membersService.remove(params.albumId, params.userId, userId);
      return { status: 204, body: undefined };
    });
  }

  @TsRestHandler(items.get)
  public item(@UserId() userId: string) {
    return tsRestHandler(items.get, async ({ params: { itemId }, query }) => ({
      status: 200,
      body: await this.albumsService.item(itemId, userId, query.album),
    }));
  }
}
