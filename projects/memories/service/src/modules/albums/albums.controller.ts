import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { AlbumsService, OriginalsService } from '@libs/photos-library-core';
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
    private readonly originals: OriginalsService,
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

  @Implement(albums.delete)
  public delete(@UserId() userId: string) {
    return implement(albums.delete).handler(
      async ({
        input: {
          params: { albumId },
        },
      }) => {
        await this.albumsService.delete(albumId, userId);
      },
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

  @Implement(albums.addItems)
  public addItems(@UserId() userId: string) {
    return implement(albums.addItems).handler(
      ({
        input: {
          params: { albumId },
          body: { itemIds },
        },
      }) => this.albumsService.addItems(albumId, itemIds, userId),
    );
  }

  @Implement(albums.deleteItems)
  public deleteItems(@UserId() userId: string) {
    return implement(albums.deleteItems).handler(
      ({
        input: {
          params: { albumId },
          body: { itemIds },
        },
      }) => this.albumsService.deleteItems(albumId, itemIds, userId),
    );
  }

  @Implement(albums.removeItems)
  public removeItems(@UserId() userId: string) {
    return implement(albums.removeItems).handler(
      ({
        input: {
          params: { albumId },
          body: { itemIds },
        },
      }) => this.albumsService.removeItems(albumId, itemIds, userId),
    );
  }

  @Implement(albums.moveItems)
  public moveItems(@UserId() userId: string) {
    return implement(albums.moveItems).handler(
      ({
        input: {
          params: { albumId },
          body,
        },
      }) => this.albumsService.moveItems(albumId, body, userId),
    );
  }

  @Implement(albums.members)
  public members(@UserId() userId: string) {
    return implement(albums.members).handler(
      ({
        input: {
          params: { albumId },
        },
      }) => this.membersService.list(albumId, userId),
    );
  }

  @Implement(albums.addMember)
  public addMember(@UserId() userId: string) {
    return implement(albums.addMember).handler(({ input: { params } }) =>
      this.membersService.add(params.albumId, params.userId, userId),
    );
  }

  @Implement(albums.removeMember)
  public removeMember(@UserId() userId: string) {
    return implement(albums.removeMember).handler(
      async ({ input: { params } }) => {
        await this.membersService.remove(params.albumId, params.userId, userId);
      },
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
}
