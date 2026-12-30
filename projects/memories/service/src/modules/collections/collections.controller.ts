import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { CollectionsService } from './collections.service';

const { albums, collections } = memoriesRootRouter;

/**
 * Collections, and albums with each of theirs as one entry, for signed-in users with a `memories`
 * grant: only in the albums each one owns or was added to.
 */
@UseGuards(ConvexJwtGuard)
@Controller()
export class CollectionsController {
  constructor(private readonly collectionsService: CollectionsService) {}

  @Implement(albums.entries)
  public entries(@UserId() userId: string) {
    return implement(albums.entries).handler(({ input: { params, query } }) =>
      this.collectionsService.entriesPage(params.albumId, query, userId),
    );
  }

  @Implement(albums.entryMonths)
  public entryMonths(@UserId() userId: string) {
    return implement(albums.entryMonths).handler(
      ({ input: { params, query } }) =>
        this.collectionsService.entryMonths(
          params.albumId,
          query.timeZone,
          userId,
        ),
    );
  }

  @Implement(albums.entryItemIds)
  public entryItemIds(@UserId() userId: string) {
    return implement(albums.entryItemIds).handler(
      ({ input: { params, query } }) =>
        this.collectionsService.entryItemIds(params.albumId, query, userId),
    );
  }

  @Implement(albums.entryItem)
  public entryItem(@UserId() userId: string) {
    return implement(albums.entryItem).handler(({ input: { params } }) =>
      this.collectionsService.entryItem(params.albumId, params.itemId, userId),
    );
  }

  @Implement(collections.list)
  public list(@UserId() userId: string) {
    return implement(collections.list).handler(({ input: { query } }) =>
      this.collectionsService.list(query, userId),
    );
  }

  @Implement(collections.create)
  public create(@UserId() userId: string) {
    return implement(collections.create).handler(({ input: { body } }) =>
      this.collectionsService.create(body, userId),
    );
  }

  @Implement(collections.get)
  public get(@UserId() userId: string) {
    return implement(collections.get).handler(({ input: { params } }) =>
      this.collectionsService.get(params.collectionId, userId),
    );
  }

  @Implement(collections.update)
  public update(@UserId() userId: string) {
    return implement(collections.update).handler(
      ({ input: { params, body } }) =>
        this.collectionsService.rename(params.collectionId, body.title, userId),
    );
  }

  @Implement(collections.delete)
  public delete(@UserId() userId: string) {
    return implement(collections.delete).handler(
      async ({ input: { params } }) => {
        await this.collectionsService.delete(params.collectionId, userId);
      },
    );
  }

  @Implement(collections.items)
  public items(@UserId() userId: string) {
    return implement(collections.items).handler(
      ({ input: { params, query } }) =>
        this.collectionsService.itemsPage(params.collectionId, query, userId),
    );
  }

  @Implement(collections.months)
  public months(@UserId() userId: string) {
    return implement(collections.months).handler(
      ({ input: { params, query } }) =>
        this.collectionsService.months(
          params.collectionId,
          query.timeZone,
          userId,
        ),
    );
  }

  @Implement(collections.itemIds)
  public itemIds(@UserId() userId: string) {
    return implement(collections.itemIds).handler(
      ({ input: { params, query } }) =>
        this.collectionsService.itemIds(params.collectionId, query, userId),
    );
  }

  @Implement(collections.item)
  public item(@UserId() userId: string) {
    return implement(collections.item).handler(({ input: { params } }) =>
      this.collectionsService.item(params.collectionId, params.itemId, userId),
    );
  }

  @Implement(collections.startUpload)
  public startUpload(@UserId() userId: string) {
    return implement(collections.startUpload).handler(
      ({ input: { params, body } }) =>
        this.collectionsService.startUpload(params.collectionId, body, userId),
    );
  }

  @Implement(collections.addItems)
  public addItems(@UserId() userId: string) {
    return implement(collections.addItems).handler(
      ({ input: { params, body } }) =>
        this.collectionsService.addItems(
          params.collectionId,
          body.itemIds,
          userId,
        ),
    );
  }

  @Implement(collections.removeItems)
  public removeItems(@UserId() userId: string) {
    return implement(collections.removeItems).handler(
      ({ input: { params, body } }) =>
        this.collectionsService.removeItems(
          params.collectionId,
          body.itemIds,
          userId,
        ),
    );
  }
}
