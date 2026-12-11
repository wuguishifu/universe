import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { clipperRootRouter } from '@projects/clipper-contracts';

import {
  type Caller,
  CallerParam,
  TokenOrUserGuard,
} from '../../auth/token-or-user.guard';
import { DesktopProxyService } from '../pipeline/desktop-proxy.service';
import { PipelineService } from '../pipeline/pipeline.service';

import { ClipsService } from './clips.service';

const notFound = (clipId: string) =>
  ({ status: 404, body: { message: `No clip ${clipId}` } }) as const;

const noUpload = (clipId: string) =>
  ({
    status: 409,
    body: {
      message: `Clip ${clipId} has no upload going; create the clip again to start one`,
    },
  }) as const;

const tokenHasNoClips = {
  status: 403,
  body: { message: 'Clips belong to users; the API token has none' },
} as const;

const router = clipperRootRouter.clips;

@UseGuards(TokenOrUserGuard)
@Controller()
export class ClipsController {
  constructor(
    private readonly clipsService: ClipsService,
    private readonly pipelineService: PipelineService,
    private readonly desktopProxy: DesktopProxyService,
  ) {}

  @TsRestHandler(router.proxySpec)
  public proxySpec(@CallerParam() caller: Caller) {
    return tsRestHandler(router.proxySpec, async ({ params: { clipId } }) => {
      const clip = await this.clipsService.find(caller, clipId);
      if (!clip) return notFound(clipId);
      const spec = this.desktopProxy.spec(clip);
      if ('refused' in spec) {
        return { status: 422, body: { message: spec.refused } };
      }
      return { status: 200, body: spec };
    });
  }

  @TsRestHandler(router.signProxy)
  public signProxy(@CallerParam() caller: Caller) {
    return tsRestHandler(
      router.signProxy,
      async ({ params: { clipId }, body }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) return notFound(clipId);
        const signed = await this.desktopProxy.sign(clip, body);
        if ('refused' in signed) {
          return { status: 422, body: { message: signed.refused } };
        }
        return { status: 200, body: signed };
      },
    );
  }

  @TsRestHandler(router.completeProxy)
  public completeProxy(@CallerParam() caller: Caller) {
    return tsRestHandler(
      router.completeProxy,
      async ({ params: { clipId } }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) return notFound(clipId);
        const completed = await this.desktopProxy.complete(clip);
        if ('refused' in completed) {
          return { status: 422, body: { message: completed.refused } };
        }
        return { status: 200, body: completed };
      },
    );
  }

  @TsRestHandler(router.create)
  public create(@CallerParam() caller: Caller) {
    return tsRestHandler(router.create, async ({ body }) => {
      if (!caller.userId) return tokenHasNoClips;
      return {
        status: 200,
        body: await this.clipsService.create(caller.userId, body),
      };
    });
  }

  @TsRestHandler(router.recent)
  public recent(@CallerParam() caller: Caller) {
    return tsRestHandler(router.recent, async ({ query: { limit } }) => {
      if (!caller.userId) return tokenHasNoClips;
      return {
        status: 200,
        body: await this.clipsService.recent(caller.userId, limit),
      };
    });
  }

  @TsRestHandler(router.parts)
  public parts(@CallerParam() caller: Caller) {
    return tsRestHandler(router.parts, async ({ params: { clipId } }) => {
      const clip = await this.clipsService.find(caller, clipId);
      if (!clip) return notFound(clipId);
      const parts = await this.clipsService.parts(clip);
      if (parts === 'no_upload') return noUpload(clipId);
      return { status: 200, body: parts };
    });
  }

  @TsRestHandler(router.signParts)
  public signParts(@CallerParam() caller: Caller) {
    return tsRestHandler(
      router.signParts,
      async ({ params: { clipId }, body }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) return notFound(clipId);
        const signed = await this.clipsService.signParts(clip, body);
        if (signed === 'no_upload') return noUpload(clipId);
        if ('badPart' in signed) {
          return {
            status: 400,
            body: { message: `Clip ${clipId} has no part ${signed.badPart}` },
          };
        }
        return { status: 200, body: signed };
      },
    );
  }

  @TsRestHandler(router.complete)
  public complete(@CallerParam() caller: Caller) {
    return tsRestHandler(router.complete, async ({ params: { clipId } }) => {
      const clip = await this.clipsService.find(caller, clipId);
      if (!clip) return notFound(clipId);
      const result = await this.clipsService.complete(clip);
      if (result === 'no_upload') return noUpload(clipId);
      if (result === 'checksum_mismatch') {
        return {
          status: 422,
          body: {
            message: `Clip ${clipId}'s parts don't add up to its checksum; the upload is discarded`,
          },
        };
      }
      if ('missingParts' in result) {
        return {
          status: 409,
          body: {
            message: `Clip ${clipId} is missing ${result.missingParts.length} parts`,
            missingParts: result.missingParts,
          },
        };
      }
      return { status: 200, body: result };
    });
  }

  @TsRestHandler(router.abort)
  public abort(@CallerParam() caller: Caller) {
    return tsRestHandler(router.abort, async ({ params: { clipId } }) => {
      const clip = await this.clipsService.find(caller, clipId);
      if (!clip) return notFound(clipId);
      await this.clipsService.abort(clip);
      return { status: 204, body: undefined };
    });
  }

  @TsRestHandler(router.signThumbnail)
  public signThumbnail(@CallerParam() caller: Caller) {
    return tsRestHandler(
      router.signThumbnail,
      async ({ params: { clipId }, body }) => {
        const clip = await this.clipsService.find(caller, clipId);
        if (!clip) return notFound(clipId);
        return {
          status: 200,
          body: await this.clipsService.signThumbnail(clip, body),
        };
      },
    );
  }

  @TsRestHandler(router.process)
  public process(@CallerParam() caller: Caller) {
    return tsRestHandler(router.process, async ({ params: { clipId } }) => {
      const clip = await this.clipsService.find(caller, clipId);
      if (!clip) return notFound(clipId);
      const result = await this.pipelineService.process(clip);
      switch (result.status) {
        case 'not_uploaded':
          return {
            status: 409,
            body: {
              message: `Clip ${clipId}'s original isn't uploaded; upload its parts and complete it`,
            },
          };
        case 'edited':
          return {
            status: 409,
            body: {
              message: `Clip ${clipId} has been cut by hand, so it isn't sent through the pipeline again`,
            },
          };
        case 'not_original':
          return {
            status: 409,
            body: {
              message: `The object at clip ${clipId}'s original doesn't match its size and checksum; upload it again`,
            },
          };
        case 'too_long':
          return { status: 422, body: { message: result.message } };
        case 'ai_disabled':
          return { status: 200, body: { status: 'ai_disabled' } };
        case 'processing':
          return { status: 202, body: result.processed };
      }
    });
  }

  @TsRestHandler(router.get)
  public get(@CallerParam() caller: Caller) {
    return tsRestHandler(router.get, async ({ params: { clipId } }) => {
      const clip = await this.clipsService.find(caller, clipId);
      const status = clip && (await this.clipsService.status(clip));
      if (!status) return notFound(clipId);
      return { status: 200, body: status };
    });
  }
}
