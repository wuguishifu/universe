import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard } from '@libs/nest-convex-auth';
import { janktmRootRouter } from '@projects/janktm-contracts';

import { AlbumsService } from './albums.service';

const albums = janktmRootRouter.albums;
const items = janktmRootRouter.items;

/** The album's reads and edits, for signed-in users with a `janktm` grant. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class AlbumsController {
  constructor(private readonly albumsService: AlbumsService) {}

  @TsRestHandler(albums.list)
  public list() {
    return tsRestHandler(albums.list, async () => ({
      status: 200,
      body: await this.albumsService.list(),
    }));
  }

  @TsRestHandler(albums.create)
  public create() {
    return tsRestHandler(albums.create, async ({ body }) => ({
      status: 201,
      body: await this.albumsService.create(body),
    }));
  }

  @TsRestHandler(albums.getBySlug)
  public getBySlug() {
    return tsRestHandler(albums.getBySlug, async ({ params: { slug } }) => ({
      status: 200,
      body: await this.albumsService.getBySlug(slug),
    }));
  }

  @TsRestHandler(albums.update)
  public update() {
    return tsRestHandler(
      albums.update,
      async ({ params: { albumId }, body }) => ({
        status: 200,
        body: await this.albumsService.setHappenedAt(albumId, body.happenedAt),
      }),
    );
  }

  @TsRestHandler(albums.items)
  public items() {
    return tsRestHandler(
      albums.items,
      async ({ params: { albumId }, query }) => ({
        status: 200,
        body: await this.albumsService.itemsPage(albumId, query),
      }),
    );
  }

  @TsRestHandler(items.get)
  public item() {
    return tsRestHandler(items.get, async ({ params: { itemId } }) => ({
      status: 200,
      body: await this.albumsService.item(itemId),
    }));
  }

  @TsRestHandler(items.legacy)
  public legacyItem() {
    return tsRestHandler(items.legacy, async ({ params: { legacyId } }) => ({
      status: 200,
      body: await this.albumsService.legacyItem(legacyId),
    }));
  }
}
