import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { UploadsService } from '@libs/photos-library-core';
import { memoriesRootRouter } from '@projects/memories-contracts';

const router = memoriesRootRouter.uploads;

/** Uploads into the album, for signed-in users with a `memories` grant, each on their own uploads. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Implement(router.start)
  public start(@UserId() userId: string) {
    return implement(router.start).handler(({ input: { body } }) =>
      this.uploadsService.start(userId, body),
    );
  }

  @Implement(router.signParts)
  public signParts(@UserId() userId: string) {
    return implement(router.signParts).handler(
      ({
        input: {
          params: { uploadId },
          body,
        },
      }) => this.uploadsService.signParts(userId, uploadId, body),
    );
  }

  @Implement(router.complete)
  public complete(@UserId() userId: string) {
    return implement(router.complete).handler(
      async ({
        input: {
          params: { uploadId },
        },
      }) => {
        await this.uploadsService.complete(userId, uploadId);
      },
    );
  }

  @Implement(router.abort)
  public abort(@UserId() userId: string) {
    return implement(router.abort).handler(
      ({
        input: {
          params: { uploadId },
          body,
        },
      }) => this.uploadsService.abort(userId, uploadId, body.s3UploadId),
    );
  }

  @Implement(router.statuses)
  public statuses(@UserId() userId: string) {
    return implement(router.statuses).handler(({ input: { body } }) =>
      this.uploadsService.statuses(userId, body.uploadIds),
    );
  }
}
