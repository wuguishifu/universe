import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { UploadsService } from '@libs/photos-library-core';
import { memoriesRootRouter } from '@projects/memories-contracts';

const router = memoriesRootRouter.uploads;

/** Uploads into the album, for signed-in users with a `memories` grant, each on their own uploads. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @TsRestHandler(router.start)
  public start(@UserId() userId: string) {
    return tsRestHandler(router.start, async ({ body }) => ({
      status: 201,
      body: await this.uploadsService.start(userId, body),
    }));
  }

  @TsRestHandler(router.signParts)
  public signParts(@UserId() userId: string) {
    return tsRestHandler(
      router.signParts,
      async ({ params: { uploadId }, body }) => ({
        status: 200,
        body: await this.uploadsService.signParts(userId, uploadId, body),
      }),
    );
  }

  @TsRestHandler(router.complete)
  public complete(@UserId() userId: string) {
    return tsRestHandler(router.complete, async ({ params: { uploadId } }) => {
      await this.uploadsService.complete(userId, uploadId);
      return { status: 204, body: undefined };
    });
  }

  @TsRestHandler(router.abort)
  public abort(@UserId() userId: string) {
    return tsRestHandler(
      router.abort,
      async ({ params: { uploadId }, body }) => ({
        status: 200,
        body: await this.uploadsService.abort(
          userId,
          uploadId,
          body.s3UploadId,
        ),
      }),
    );
  }

  @TsRestHandler(router.statuses)
  public statuses(@UserId() userId: string) {
    return tsRestHandler(router.statuses, async ({ body }) => ({
      status: 200,
      body: await this.uploadsService.statuses(userId, body.uploadIds),
    }));
  }
}
