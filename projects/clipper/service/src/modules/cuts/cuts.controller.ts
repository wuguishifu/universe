import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import { ORPCError } from '@orpc/server';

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
  new ORPCError('NOT_FOUND', { message: `No cut ${cutId}` });

@Controller()
export class CutsController {
  constructor(private readonly cutsService: CutsService) {}

  @UseGuards(OptionalUserGuard)
  @Implement(router.get)
  public get(@OptionalUserId() viewerId: string | null) {
    return implement(router.get).handler(
      async ({
        input: {
          params: { cutId },
        },
      }) => {
        const share = await this.cutsService.share(cutId, viewerId);
        if (!share) throw notFound(cutId);
        return share;
      },
    );
  }

  @UseGuards(OptionalUserGuard)
  @Implement(router.download)
  public download(@OptionalUserId() viewerId: string | null) {
    return implement(router.download).handler(
      async ({
        input: {
          params: { cutId },
        },
      }) => {
        const download = await this.cutsService.download(cutId, viewerId);
        if (!download) throw notFound(cutId);
        return download;
      },
    );
  }

  @UseGuards(ConvexJwtGuard)
  @Implement(router.update)
  public update(@UserId() userId: string) {
    return implement(router.update).handler(
      async ({
        input: {
          params: { cutId },
          body,
        },
      }) => {
        const updated = await this.cutsService.update(userId, cutId, body);
        if (!updated) throw notFound(cutId);
        return updated;
      },
    );
  }

  @UseGuards(ConvexJwtGuard)
  @Implement(router.keep)
  public keep(@UserId() userId: string) {
    return implement(router.keep).handler(
      async ({
        input: {
          params: { cutId },
        },
      }) => {
        const found = await this.cutsService.keep(userId, cutId);
        if (!found) throw notFound(cutId);
      },
    );
  }

  @UseGuards(ConvexJwtGuard)
  @Implement(router.delete)
  public delete(@UserId() userId: string) {
    return implement(router.delete).handler(
      async ({
        input: {
          params: { cutId },
        },
      }) => {
        const deleted = await this.cutsService.delete(userId, cutId);
        if (!deleted) throw notFound(cutId);
      },
    );
  }

  @Implement(router.media)
  public media() {
    return implement(router.media).handler(
      async ({
        input: {
          params: { cutId, file },
        },
      }) => {
        const media = await this.cutsService.media(cutId, file);
        if (!media) throw notFound(cutId);
        return media;
      },
    );
  }

  @UseGuards(TokenAuthGuard)
  @Implement(router.embedObject)
  public embedObject() {
    return implement(router.embedObject).handler(
      async ({
        input: {
          params: { cutId },
        },
      }) => {
        const object = await this.cutsService.embedObject(cutId);
        if (!object) throw notFound(cutId);
        return object;
      },
    );
  }
}
