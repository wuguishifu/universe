import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import {
  OptionalUserGuard,
  OptionalUserId,
} from '../../auth/optional-user.guard';
import { TokenAuthGuard } from '../../auth/token-auth.guard';

import { CutsService } from './cuts.service';

const router = clipperRootRouter.cuts;

const notFound = (cutId: string) =>
  ({ status: 404, body: { message: `No cut ${cutId}` } }) as const;

@Controller()
export class CutsController {
  constructor(private readonly cutsService: CutsService) {}

  @UseGuards(OptionalUserGuard)
  @TsRestHandler(router.get)
  public get(@OptionalUserId() viewerId: string | null) {
    return tsRestHandler(router.get, async ({ params: { cutId } }) => {
      const share = await this.cutsService.share(cutId, viewerId);
      return share ? { status: 200, body: share } : notFound(cutId);
    });
  }

  @UseGuards(OptionalUserGuard)
  @TsRestHandler(router.download)
  public download(@OptionalUserId() viewerId: string | null) {
    return tsRestHandler(router.download, async ({ params: { cutId } }) => {
      const download = await this.cutsService.download(cutId, viewerId);
      return download ? { status: 200, body: download } : notFound(cutId);
    });
  }

  @UseGuards(ConvexJwtGuard)
  @TsRestHandler(router.update)
  public update(@UserId() userId: string) {
    return tsRestHandler(router.update, async ({ params: { cutId }, body }) => {
      const updated = await this.cutsService.update(userId, cutId, body);
      return updated ? { status: 200, body: updated } : notFound(cutId);
    });
  }

  @UseGuards(ConvexJwtGuard)
  @TsRestHandler(router.delete)
  public delete(@UserId() userId: string) {
    return tsRestHandler(router.delete, async ({ params: { cutId } }) => {
      const deleted = await this.cutsService.delete(userId, cutId);
      return deleted ? { status: 204, body: undefined } : notFound(cutId);
    });
  }

  @UseGuards(ConvexJwtGuard)
  @TsRestHandler(router.transcript)
  public transcript(@UserId() userId: string) {
    return tsRestHandler(router.transcript, async ({ params: { cutId } }) => {
      const transcript = await this.cutsService.transcript(userId, cutId);
      return transcript ? { status: 200, body: transcript } : notFound(cutId);
    });
  }

  @TsRestHandler(router.media)
  public media() {
    return tsRestHandler(router.media, async ({ params: { cutId, file } }) => {
      const media = await this.cutsService.media(cutId, file);
      return media ? { status: 200, body: media } : notFound(cutId);
    });
  }

  @UseGuards(TokenAuthGuard)
  @TsRestHandler(router.embedObject)
  public embedObject() {
    return tsRestHandler(router.embedObject, async ({ params: { cutId } }) => {
      const object = await this.cutsService.embedObject(cutId);
      return object ? { status: 200, body: object } : notFound(cutId);
    });
  }
}
